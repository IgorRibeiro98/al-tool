"""Os outros nomes das colunas, já guardados: esquecer um."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from ...services.nomes_de_coluna import esquecer

router = APIRouter(prefix="/nomes-de-coluna", tags=["nomes-de-coluna"])


@router.delete("/{nome_id:int}")
def delete(nome_id: int, request: Request):  # type: ignore[no-untyped-def]
    if not esquecer(request.app.state.store, nome_id):
        return JSONResponse(status_code=404, content={"error": "Esse nome já não existe."})
    return Response(status_code=204)
