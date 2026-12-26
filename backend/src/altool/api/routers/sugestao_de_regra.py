"""A regra sugerida pelos dados: pedir a busca, acompanhar, cancelar e salvar."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import JSONResponse, Response
from pydantic import (AfterValidator, BaseModel, Field, StrictBool, StrictInt, StrictStr,
                      ValidationError)

from ...services.buscas import Buscas
from ...services.sugestao_de_regra import BaseMudou, ColunaSumiu, SemProposta, SugestaoDeRegra

router = APIRouter(prefix="/sugestao-de-regra", tags=["sugestao-de-regra"])

_Id = Annotated[StrictInt, Field(ge=1, le=2**63 - 1)]  # até onde vai um id no SQLite
_Ids = Annotated[list[_Id], Field(max_length=1000)]


def _unicode(texto: str) -> str:
    texto.encode()  # um substituto solto passa pelo JSON, e não se grava nem se devolve
    return texto


_Texto = Annotated[StrictStr, AfterValidator(_unicode)]
_Par = tuple[_Texto, _Texto]


class _Pedido(BaseModel):
    a: _Ids
    b: _Ids
    chave: list[_Par] | None = None
    valor: _Par | None = None


class _Base(BaseModel):
    id: _Id
    leituras: StrictInt


class _Bases(BaseModel):
    a: _Base
    b: _Base


class _Valor(BaseModel):
    a: _Texto
    b: _Texto
    inverter: StrictBool


class _Estorno(BaseModel):
    estornoC: _Texto
    documento: _Texto
    soma: _Texto


class _Cancelamento(BaseModel):
    coluna: _Texto
    cancelado: _Texto


class _Regra(BaseModel):
    nome: _Texto
    bases: _Bases
    chave: list[_Par]
    valor: _Valor
    estorno: _Estorno | None = None
    cancelamento: _Cancelamento | None = None


def _svc(request: Request) -> Buscas:
    return request.app.state.buscas  # type: ignore[no-any-return]


@router.post("")
def comecar(request: Request, body: Any = Body(default=None)):  # type: ignore[no-untyped-def]
    try:
        pedido = _Pedido.model_validate(body)
    except ValidationError:
        return JSONResponse(status_code=400, content={
            "error": "O pedido da busca veio em um formato que não é aceito."})
    try:
        busca = _svc(request).comecar(pedido.a, pedido.b, pedido.chave, pedido.valor)
    except SemProposta as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    return JSONResponse(status_code=202, content={"id": busca})


@router.post("/salvar")
def salvar(request: Request, body: Any = Body(default=None)):  # type: ignore[no-untyped-def]
    try:
        regra = _Regra.model_validate(body)
    except ValidationError:
        return JSONResponse(status_code=400, content={
            "error": "O pedido para salvar veio em um formato que não é aceito."})
    servico: SugestaoDeRegra = request.app.state.sugestao
    try:
        criadas = servico.salvar(regra.model_dump())
    except BaseMudou as e:
        return JSONResponse(status_code=409, content={"error": str(e), "codigo": "BASE_MUDOU"})
    except ColunaSumiu as e:
        return JSONResponse(status_code=400, content={"error": str(e), "codigo": e.codigo})
    except ValueError as e:
        return JSONResponse(status_code=400, content={"error": str(e)})
    return JSONResponse(status_code=201, content=criadas)


@router.get("/{busca}")
def ver(busca: str, request: Request):  # type: ignore[no-untyped-def]
    res = _svc(request).ver(busca)
    if res is None:
        return JSONResponse(status_code=404, content={"error": "Essa busca já não existe."})
    return res


@router.delete("/{busca}")
def cancelar(busca: str, request: Request) -> Response:
    _svc(request).cancelar(busca)
    return Response(status_code=204)
