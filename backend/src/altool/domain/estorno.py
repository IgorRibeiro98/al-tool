"""Regra de estorno (Base A × Base A).

"Estorno c/" cita o documento que a linha estorna. Documentos ligados por citação formam um
grupo; o que zera é estorno, e o que cita sem zerar não vai para a conciliação.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Hashable, Sequence

from .chaves import normalizar_parte
from .constants import (
    GROUP_DOC_ESTORNADOS,
    GROUP_ESTORNO,
    STATUS_CONCILIADO,
    STATUS_NAO_AVALIADO,
)

ESTORNADO = (STATUS_CONCILIADO, GROUP_ESTORNO)
SEM_PAR = (STATUS_NAO_AVALIADO, GROUP_DOC_ESTORNADOS)


@dataclass(frozen=True)
class LinhaEstorno:
    id: int
    estorno_com: str | None
    documento: str | None
    centavos: int


def normalizar_documento(texto: object) -> str | None:
    """Número de documento comparável. Zero é o "sem documento" de alguns sistemas."""
    d = normalizar_parte(texto)
    return None if d == "0" else d


def marcar_estornos(linhas: Sequence[LinhaEstorno]) -> dict[int, tuple[str, str]]:
    """{id: (status, grupo)}; linha ausente segue para a conciliação.

    Em cada grupo de documentos ligados:
      1. a soma inteira zera → todas são estorno;
      2. senão, pares que se citam e se anulam são estorno;
      3. do que sobra, quem tem "Estorno c/" preenchido fica como documento estornado.
    """
    refs = {ln.id: normalizar_documento(ln.estorno_com) for ln in linhas}
    docs = {ln.id: normalizar_documento(ln.documento) for ln in linhas}
    citados = set(refs.values()) - {None}

    pai: dict[Hashable, Hashable] = {}

    def raiz(x: Hashable) -> Hashable:
        pai.setdefault(x, x)
        while pai[x] != x:
            pai[x] = pai[pai[x]]
            x = pai[x]
        return x

    for ln in linhas:
        ref, doc = refs[ln.id], docs[ln.id]
        if ref is not None and doc is not None:
            pai[raiz(ref)] = raiz(doc)

    grupos: dict[Hashable, list[LinhaEstorno]] = defaultdict(list)
    for ln in linhas:
        ref, doc = refs[ln.id], docs[ln.id]
        if ref is not None or doc in citados:
            grupos[raiz(ref if ref is not None else doc)].append(ln)

    marcas: dict[int, tuple[str, str]] = {}
    for grupo in grupos.values():
        if len(grupo) > 1 and sum(ln.centavos for ln in grupo) == 0:
            marcas.update((ln.id, ESTORNADO) for ln in grupo)
            continue
        livres: dict[tuple[str | None, int], list[int]] = defaultdict(list)
        for ln in reversed(grupo):  # pop() devolve a primeira da planilha
            livres[(docs[ln.id], ln.centavos)].append(ln.id)
        for ln in grupo:
            if ln.id in marcas or refs[ln.id] is None:
                continue
            candidatas = livres[(refs[ln.id], -ln.centavos)]
            while candidatas:
                par = candidatas.pop()
                if par != ln.id and par not in marcas:
                    marcas[ln.id] = marcas[par] = ESTORNADO
                    break
        for ln in grupo:
            if refs[ln.id] is not None:
                marcas.setdefault(ln.id, SEM_PAR)
    return marcas
