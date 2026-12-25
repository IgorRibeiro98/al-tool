"""Versões da tabela de uma base: `base_7` (antiga), `base_7_v1`, `base_7_v2`…

`bases.tabela_sqlite` aponta para a atual. Versão citada na fotografia de alguma conciliação é
preservada; sem uso, é apagada.
"""

from __future__ import annotations

import json
import re

import duckdb

from ..engine.data_store import DuckDBStore
from ..metadata.store import MetadataStore


def _tabelas(con: duckdb.DuckDBPyConnection, base_id: int) -> dict[str, int]:
    """{tabela: versão} da base; a sem versão conta como 0."""
    out = {}
    for (nome,) in con.execute("SELECT table_name FROM information_schema.tables").fetchall():
        if m := re.fullmatch(rf"base_{base_id}(?:_v(\d+))?", nome):
            out[nome] = int(m[1] or 0)
    return out


def _em_uso(store: MetadataStore) -> set[str]:
    out = set()
    for r in store.query_all(
        "SELECT fotografia FROM jobs_conciliacao WHERE fotografia IS NOT NULL"
    ):
        foto = json.loads(r["fotografia"])
        out |= {foto[lado]["tabela"] for lado in ("base_a", "base_b") if foto[lado]}
    return out


def _atual(store: MetadataStore, base_id: int) -> str | None:
    row = store.query_one("SELECT tabela_sqlite FROM bases WHERE id = ?", (base_id,))
    return row["tabela_sqlite"] if row else None


def proxima_tabela(con: duckdb.DuckDBPyConnection, base_id: int) -> str:
    return f"base_{base_id}_v{max(_tabelas(con, base_id).values(), default=0) + 1}"


def tabela_para_alterar(
    store: MetadataStore, con: duckdb.DuckDBPyConnection, base_id: int
) -> str:
    """A tabela atual, ou uma cópia (que passa a ser a atual) se uma conciliação a usa."""
    atual = _atual(store, base_id)
    if not atual:
        raise ValueError(f"base {base_id} não ingerida")
    if atual not in _em_uso(store):
        return atual
    nova = proxima_tabela(con, base_id)
    # A ordem se mantém sem ORDER BY, que não cabe na memória com 200 colunas.
    con.execute(f'CREATE TABLE "{nova}" AS SELECT * FROM "{atual}"')
    with store.tx() as tx:
        tx.execute("UPDATE bases SET tabela_sqlite=?, updated_at=datetime('now') WHERE id=?",
                   (nova, base_id))
    return nova


def limpar(store: MetadataStore, data: DuckDBStore, base_id: int) -> list[str]:
    """Apaga as versões que não são a atual nem de alguma conciliação."""
    manter = _em_uso(store) | {_atual(store, base_id)}
    with data.use() as con:
        sobras = [t for t in _tabelas(con, base_id) if t not in manter]
        for t in sobras:
            con.execute(f'DROP TABLE "{t}"')
    return sobras
