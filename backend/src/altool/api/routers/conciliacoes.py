"""Router de conciliações — espelha routes/conciliacoes.ts (create → polling → resultado)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Query, Request
from fastapi.responses import FileResponse, JSONResponse

from ...services.conciliacoes import ConciliacaoService
from ...services.tela_atrasada import TelaAtrasada
from ...services.verificacao import ColunasAusentes

router = APIRouter(prefix="/conciliacoes", tags=["conciliacoes"])


def _svc(request: Request) -> ConciliacaoService:
    return request.app.state.conciliacoes  # type: ignore[no-any-return]


@router.post("")
def create(request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    try:
        job = _svc(request).create_job(body)
    except ColunasAusentes as e:
        return JSONResponse(status_code=400, content={
            "error": "A configuração não serve para estas bases.", "faltas": e.faltas})
    except TelaAtrasada as e:
        return JSONResponse(status_code=409, content={"error": str(e), "codigo": "TELA_ATRASADA"})
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    return JSONResponse(status_code=201, content=job)


@router.get("")
def list_jobs(
    request: Request, page: int = 1, pageSize: int | None = None,
    limit: int | None = None, status: str | None = None,
) -> dict:
    return _svc(request).list_jobs(page=page, page_size=pageSize or limit or 20, status=status)


@router.get("/pendencias")
def pendencias(request: Request) -> dict:
    return {"data": _svc(request).pendencias()}


@router.get("/{job_id:int}")
def get_job(job_id: int, request: Request):  # type: ignore[no-untyped-def]
    res = _svc(request).get_with_metrics(job_id)
    if res is None:
        return JSONResponse(status_code=404, content={"error": "job not found"})
    return res


@router.get("/{job_id:int}/avisos")
def avisos(job_id: int, request: Request):  # type: ignore[no-untyped-def]
    if not _svc(request).existe(job_id):
        return JSONResponse(status_code=404, content={"error": "job not found"})
    return {"data": request.app.state.avisos.listar("conciliacao", job_id)}


@router.get("/{job_id:int}/resultado")
def resultado(
    job_id: int, request: Request, page: int = 1, pageSize: int = 50,
    status: str | None = None, search: str | None = None, searchColumn: str | None = None,
):  # type: ignore[no-untyped-def]
    try:
        res = _svc(request).resultado(
            job_id, page=page, page_size=pageSize, status=status,
            search=search, search_column=searchColumn,
        )
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    if res is None:
        return JSONResponse(status_code=404, content={"error": "job not found"})
    return res


@router.get("/{job_id:int}/notas")
def notas(
    job_id: int, request: Request, page: int = 1, pageSize: int = 50,
    situacao: str | None = None, grupo: str | None = None, lado: str | None = None,
    search: str | None = None, searchColumn: str | None = None, ordem: str = "arquivo",
    colunasA: list[str] = Query(default=[]), colunasB: list[str] = Query(default=[]),
):  # type: ignore[no-untyped-def]
    try:
        res = _svc(request).notas(
            job_id, page=page, page_size=pageSize, situacao=situacao, grupo=grupo, lado=lado,
            search=search, search_column=searchColumn, ordem=ordem,
            colunas_a=colunasA, colunas_b=colunasB,
        )
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    if res is None:
        return JSONResponse(status_code=404, content={"error": "job not found"})
    return res


@router.get("/{job_id:int}/notas/{nota_id}")
def nota(
    job_id: int, nota_id: str, request: Request,
    colunasA: list[str] = Query(default=[]), colunasB: list[str] = Query(default=[]),
):  # type: ignore[no-untyped-def]
    try:
        res = _svc(request).nota(job_id, nota_id, colunas_a=colunasA, colunas_b=colunasB)
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    if res is None:
        return JSONResponse(status_code=404, content={"error": "Nota não encontrada."})
    return res


@router.post("/{job_id:int}/exportar")
def exportar(job_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    raw = body.get("sheets") if isinstance(body, dict) else None
    sheets = [str(s) for s in raw] if isinstance(raw, list) else None
    code, payload = _svc(request).exportar(job_id, sheets)
    return JSONResponse(status_code=code, content=payload)


@router.get("/{job_id:int}/export-status")
def export_status(job_id: int, request: Request):  # type: ignore[no-untyped-def]
    res = _svc(request).export_status(job_id)
    if res is None:
        return JSONResponse(status_code=404, content={"error": "job not found"})
    return res


@router.get("/{job_id:int}/download")
def download(job_id: int, request: Request):  # type: ignore[no-untyped-def]
    info = _svc(request).download_info(job_id)
    if info is None:
        return JSONResponse(status_code=404, content={"error": "arquivo não encontrado"})
    return FileResponse(info["path"], media_type=info["media_type"], filename=info["filename"])


@router.delete("/{job_id:int}")
def delete(job_id: int, request: Request) -> dict:
    return _svc(request).delete(job_id)
