"""A regra sugerida pelos dados: pedir a busca, acompanhar e cancelar."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, StrictInt, StrictStr, ValidationError

from ...services.buscas import Buscas
from ...services.sugestao_de_regra import SemProposta

router = APIRouter(prefix="/sugestao-de-regra", tags=["sugestao-de-regra"])

# Até onde vai um id no SQLite.
_Ids = Annotated[list[Annotated[StrictInt, Field(ge=1, le=2**63 - 1)]], Field(max_length=1000)]
_Par = tuple[StrictStr, StrictStr]


class _Pedido(BaseModel):
    a: _Ids
    b: _Ids
    chave: list[_Par] | None = None
    valor: _Par | None = None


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
