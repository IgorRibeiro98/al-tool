"""Router de bases — espelha routes/bases.ts (fatia central: list, get, columns, preview,
upload multipart, ingest assíncrono, delete)."""

from __future__ import annotations

import shutil
import uuid
from pathlib import Path

from typing import Any, Callable

from fastapi import APIRouter, Body, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse

from ...services.bases import BasesService, NomeRepetido, upload_dir

router = APIRouter(prefix="/bases", tags=["bases"])


def _svc(request: Request) -> BasesService:
    return request.app.state.bases  # type: ignore[no-any-return]


# ---- subtypes (antes de /{base_id}; 'subtypes' não casa com {base_id:int}) ----
@router.get("/subtypes")
def list_subtypes(request: Request) -> dict:
    return {"data": _svc(request).list_subtypes()}


def _subtipo(gravar: Callable[[], dict[str, Any] | None], status: int = 200) -> JSONResponse:
    try:
        s = gravar()
    except (ValueError, NomeRepetido) as e:
        return JSONResponse(status_code=409 if isinstance(e, NomeRepetido) else 400,
                            content={"error": str(e)})
    if s is None:
        return JSONResponse(status_code=404, content={"error": "not found"})
    return JSONResponse(status_code=status, content={"data": s})


@router.post("/subtypes")
def create_subtype(request: Request, body: dict[str, Any] = Body(default={})) -> JSONResponse:
    return _subtipo(lambda: _svc(request).create_subtype(body.get("name")), 201)


@router.get("/subtypes/{sub_id:int}")
def get_subtype(sub_id: int, request: Request):  # type: ignore[no-untyped-def]
    s = _svc(request).get_subtype(sub_id)
    return {"data": s} if s else JSONResponse(status_code=404, content={"error": "not found"})


@router.put("/subtypes/{sub_id:int}")
def update_subtype(
    sub_id: int, request: Request, body: dict[str, Any] = Body(default={})
) -> JSONResponse:
    return _subtipo(lambda: _svc(request).update_subtype(sub_id, body.get("name")))


@router.delete("/subtypes/{sub_id:int}")
def delete_subtype(sub_id: int, request: Request) -> dict:
    return _svc(request).delete_subtype(sub_id)


@router.get("")
def list_bases(
    request: Request, page: int = 1, pageSize: int | None = None,
    limit: int | None = None, tipo: str | None = None,
    periodo: str | None = None, subtype: str | None = None,
) -> dict:
    size = pageSize or limit or 20
    return _svc(request).list_bases(
        page=page, page_size=size, tipo=tipo, periodo=periodo, subtype=subtype
    )


@router.get("/{base_id:int}")
def get_base(base_id: int, request: Request):  # type: ignore[no-untyped-def]
    base = _svc(request).get_base(base_id)
    if base is None:
        return JSONResponse(status_code=404, content={"error": "Base not found"})
    return base


@router.get("/{base_id:int}/columns")
def get_columns(base_id: int, request: Request) -> dict:
    return {"data": _svc(request).get_columns(base_id)}


@router.get("/{base_id:int}/parecida")
def get_parecida(base_id: int, request: Request):  # type: ignore[no-untyped-def]
    """A base de que sugerir copiar o formato, ou nulo."""
    achada = _svc(request).parecida(base_id)
    if achada is None and not _svc(request).existe(base_id):
        return JSONResponse(status_code=404, content={"error": "Base not found"})
    return {"data": achada}


@router.get("/{base_id:int}/avisos")
def avisos(base_id: int, request: Request):  # type: ignore[no-untyped-def]
    if _svc(request).get_base(base_id) is None:
        return JSONResponse(status_code=404, content={"error": "Base not found"})
    return {"data": request.app.state.avisos.listar("base", base_id)}


@router.get("/{base_id:int}/preview")
def preview(base_id: int, request: Request):  # type: ignore[no-untyped-def]
    try:
        result = _svc(request).preview(base_id)
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    if result is None:
        return JSONResponse(status_code=404, content={"error": "Base not found"})
    return result


@router.post("/{base_id:int}/ingest")
def ingest_base(base_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    result = _svc(request).enqueue_ingest(
        base_id, automatica=body.get("automatica") is True, reler=body.get("reler") is True)
    if result is None:
        return JSONResponse(status_code=404, content={"error": "Base not found"})
    return JSONResponse(status_code=202, content=result)


@router.patch("/{base_id:int}")
def patch_base(base_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    try:
        b = _svc(request).patch_base(base_id, body)
    except LookupError as e:
        return JSONResponse(status_code=404, content={"error": str(e)})
    return {"data": b} if b else JSONResponse(status_code=404, content={"error": "Base not found"})


@router.patch("/{base_id:int}/columns/{col_id:int}")
def patch_column(base_id: int, col_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    c = _svc(request).patch_column(base_id, col_id, body.get("is_monetary"))
    if c is None:
        return JSONResponse(status_code=404, content={"error": "column not found"})
    return {"success": True, "data": c}


@router.post("/{base_id:int}/reuse-monetary")
def reuse_monetary(base_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    try:
        return _svc(request).reuse_monetary(base_id, body)
    except LookupError as e:
        return JSONResponse(status_code=404, content={"error": str(e)})


@router.post("/{base_id:int}/columns/derived")
def create_derived(base_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    try:
        result = _svc(request).create_derived(base_id, body.get("sourceColumn"), body.get("op", ""))
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    return JSONResponse(status_code=202 if result.get("background") else 201, content=result)


@router.get("/{base_id:int}/coluna-valor")
def get_coluna_valor(base_id: int, request: Request):  # type: ignore[no-untyped-def]
    r = _svc(request).coluna_valor(base_id)
    return r if r else JSONResponse(status_code=404, content={"error": "Base not found"})


@router.put("/{base_id:int}/coluna-valor")
def put_coluna_valor(base_id: int, request: Request, body: dict[str, Any] = Body(default={})):  # type: ignore[no-untyped-def]
    coluna = body.get("coluna")
    if not isinstance(coluna, str) or not coluna:
        return JSONResponse(status_code=400, content={"error": "coluna é obrigatória"})
    try:
        b = _svc(request).definir_coluna_valor(base_id, coluna)
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    return {"data": b} if b else JSONResponse(status_code=404, content={"error": "Base not found"})


@router.get("/{base_id:int}/columns/derived/jobs")
def list_derived_jobs(base_id: int, request: Request) -> dict:
    return {"jobs": _svc(request).list_derived_jobs(base_id)}


@router.get("/{base_id:int}/columns/derived/jobs/{job_id:int}")
def get_derived_job(base_id: int, job_id: int, request: Request):  # type: ignore[no-untyped-def]
    j = _svc(request).get_derived_job(job_id)
    return {"job": j} if j else JSONResponse(status_code=404, content={"error": "job not found"})


@router.delete("/{base_id:int}/columns/derived/jobs/{job_id:int}")
def delete_derived_job(base_id: int, job_id: int, request: Request):  # type: ignore[no-untyped-def]
    try:
        apagou = _svc(request).delete_derived_job(base_id, job_id)
    except ValueError as e:
        return JSONResponse(status_code=409, content={"error": str(e)})
    if not apagou:
        return JSONResponse(status_code=404, content={"error": "job not found"})
    return {"success": True}


@router.delete("/{base_id:int}")
def delete_base(base_id: int, request: Request) -> dict:
    return _svc(request).delete_base(base_id)


_TIPOS = ("CONTABIL", "FISCAL")


def _pick(values: list[str], index: int) -> str:
    """Valor do arquivo `index` num campo repetido do multipart (fiel ao pickValue da v1).

    A tela envia cada campo uma vez por arquivo, na mesma ordem; um valor único vale para todos.
    """
    if len(values) == 1:
        return values[0].strip()
    return values[index].strip() if index < len(values) else ""


def _positive_int(value: str, campo: str, arquivo: str) -> int:
    """Inteiro >= 1; vazio vira 1 (padrão de linha/coluna de cabeçalho)."""
    try:
        n = int(value or 1)
    except ValueError:
        n = 0
    if n < 1:
        raise ValueError(f'Campo "{campo}" inválido para o arquivo {arquivo}.')
    return n


@router.post("")
async def create_bases(  # type: ignore[no-untyped-def]
    request: Request,
    arquivo: list[UploadFile] = File(...),
    tipo: list[str] = Form([]),
    subtype: list[str] = Form([]),
    nome: list[str] = Form([]),
    periodo: list[str] = Form([]),
    header_linha_inicial: list[str] = Form([]),
    header_coluna_inicial: list[str] = Form([]),
    reference_base_id: list[str] = Form([]),
):
    # Valida todos os arquivos antes de gravar qualquer um: um lote inválido não deixa sobras.
    items: list[dict[str, Any]] = []
    try:
        for i, f in enumerate(arquivo):
            filename = Path(f.filename or "arquivo").name
            if _pick(tipo, i) not in _TIPOS:
                raise ValueError(
                    f'Campo "tipo" inválido para o arquivo {filename}. Use CONTABIL ou FISCAL.'
                )
            ref = _pick(reference_base_id, i)
            referencia = _positive_int(ref, "reference_base_id", filename) if ref else None
            if referencia and not _svc(request).existe(referencia):
                raise ValueError(
                    f"A base escolhida para copiar o formato de {filename} não existe mais.")
            items.append({
                "tipo": _pick(tipo, i),
                "subtype": _pick(subtype, i) or None,
                "nome": _pick(nome, i) or Path(filename).stem,
                "periodo": _pick(periodo, i) or None,
                "header_linha_inicial": _positive_int(
                    _pick(header_linha_inicial, i), "header_linha_inicial", filename),
                "header_coluna_inicial": _positive_int(
                    _pick(header_coluna_inicial, i), "header_coluna_inicial", filename),
                "reference_base_id": referencia,
            })
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})

    updir = upload_dir()
    updir.mkdir(parents=True, exist_ok=True)
    for f, item in zip(arquivo, items):
        dest = updir / f"{uuid.uuid4().hex}_{Path(f.filename or 'arquivo').name}"
        with dest.open("wb") as out:
            shutil.copyfileobj(f.file, out)
        item["arquivo_caminho"] = str(dest)
    bases = _svc(request).create_bases(items)
    return JSONResponse(status_code=201, content={"data": bases})
