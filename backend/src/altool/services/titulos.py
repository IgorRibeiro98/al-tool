"""O título de cada coluna de uma base, como a pessoa o vê na planilha."""

from __future__ import annotations

import re
import sqlite3
from collections import Counter
from typing import Any

from ..engine.ingest import col_letter
from ..metadata.store import MetadataStore


def criada_pelo_app(coluna: sqlite3.Row) -> bool:
    """A linha de `base_columns` é de uma coluna que não está na planilha?"""
    return bool(coluna["derivada"] or coluna["do_app"])


def colunas(store: MetadataStore, base_id: object) -> list[dict[str, Any]]:
    """As da base, com a `letra` da coluna na planilha. As que o app criou não têm.

    `col_index` conta da zero, a partir da primeira coluna lida, que pode não ser a A.
    """
    return [{**{k: r[k] for k in r.keys() if k not in ("primeira", "do_app")},
             "letra": None if criada_pelo_app(r)
             else col_letter(r["col_index"] + int(r["primeira"] or 1))}
            for r in store.query_all(
                "SELECT c.*, b.header_coluna_inicial primeira FROM base_columns c "
                "LEFT JOIN bases b ON b.id = c.base_id WHERE c.base_id = ? ORDER BY c.col_index",
                (base_id,))]


def titulos(store: MetadataStore, base_id: object) -> dict[str, str]:
    """{coluna: título}, sem as que a planilha não intitula. As de mesmo título dizem qual é cada uma."""
    todas = colunas(store, base_id)
    de = {c["sqlite_name"]: t for c in todas if (t := str(c["excel_name"] or "").strip())}
    vezes = Counter(de.values())
    return {c["sqlite_name"]: de[c["sqlite_name"]] if vezes[de[c["sqlite_name"]]] == 1
            else f'{de[c["sqlite_name"]]}, coluna {c["letra"]}' if c["letra"]
            else f'{de[c["sqlite_name"]]}, criada pelo app'
            for c in todas if c["sqlite_name"] in de}


def sem_titulo(coluna: str) -> str:
    """Como se diz uma coluna sem título: pela letra, que o nome interno dela (`col_2`) conta da zero."""
    m = re.fullmatch(r"col_(\d+)(_\d+)?", coluna)
    return f"Sem título, coluna {col_letter(int(m[1]) + 1)}" if m else coluna


def titulo_unico(store: MetadataStore, coluna: str) -> str:
    """O que as outras bases dão a essa coluna, se é um só."""
    achados = {str(r["excel_name"]).strip() for r in store.query_all(
        "SELECT excel_name FROM base_columns WHERE sqlite_name=? AND excel_name <> ''", (coluna,))}
    return achados.pop() if len(achados) == 1 else coluna
