"""Versões da tabela de uma base: `base_7` (antiga), `base_7_v1`, `base_7_v2`…

`bases.tabela_sqlite` aponta para a atual. Versão citada na fotografia de alguma conciliação é
preservada; sem uso, é apagada.

A trava dos dados (`DuckDBStore.use`) guarda também `tabela_sqlite`. Quem troca, apaga ou vai usar a
tabela de uma base descobre qual é ela, age e anota nos metadados sem soltar a trava: no intervalo,
outra janela a apagaria como sobra, ou apontaria a base de volta para a de antes.

`bases.versao` é outra coisa: um número que só cresce, e muda junto com as colunas ou a tabela.
"""

from __future__ import annotations

import json
import re
import sqlite3
from contextlib import contextmanager
from typing import Iterator

import duckdb

from ..engine.data_store import DuckDBStore
from ..engine.db import transacao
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


@contextmanager
def alterar(
    store: MetadataStore, con: duckdb.DuckDBPyConnection, base_id: int, *, sobrescreve: bool = True
) -> Iterator[str]:
    """A tabela onde mudar a base. O que for gravado nela aparece todo de uma vez, ou não aparece.

    É a própria tabela, numa transação. Crie as colunas que faltam antes de gravar em qualquer uma:
    depois de um UPDATE, o DuckDB recusa o commit de um ALTER. Se uma conciliação usa a tabela e o que
    está gravado vai mudar (`sobrescreve`), é uma cópia, que ninguém vê até `mudou` apontar para ela.
    """
    atual = _atual(store, base_id)
    if not atual:
        raise ValueError(f"base {base_id} não ingerida")
    if not sobrescreve or atual not in _em_uso(store):
        with transacao(con):
            yield atual
        return
    _apagar_sobras(store, con, base_id)  # a cópia de quando o app foi fechado no meio
    nova = proxima_tabela(con, base_id)
    # A ordem se mantém sem ORDER BY, que não cabe na memória com 200 colunas.
    con.execute(f'CREATE TABLE "{nova}" AS SELECT * FROM "{atual}"')
    try:
        yield nova
    except BaseException:
        con.execute(f'DROP TABLE "{nova}"')
        raise


def mudou(tx: sqlite3.Connection, base_id: int, tabela: str | None = None) -> None:
    """As colunas ou a tabela da base mudaram: o que as telas guardaram dela ficou velho.

    Vai na última transação da mudança, com a `tabela` que `alterar` deu. Quem leu antes dela, no
    meio, vê o número crescer e relê.
    """
    if not tx.execute(
            "UPDATE bases SET versao = versao + 1, tabela_sqlite = COALESCE(?, tabela_sqlite), "
            "tabela_vista = COALESCE(?, tabela_sqlite) WHERE id = ?",
            (tabela, tabela, base_id)).rowcount:
        # Desfaz a transação: não sobram colunas de uma base que não existe.
        raise ValueError("A base foi excluída.")


def limpar(store: MetadataStore, data: DuckDBStore, base_id: int) -> list[str]:
    """Apaga as versões que não são a atual nem de alguma conciliação."""
    with data.use() as con:
        return _apagar_sobras(store, con, base_id)


def _apagar_sobras(
    store: MetadataStore, con: duckdb.DuckDBPyConnection, base_id: int
) -> list[str]:
    manter = _em_uso(store) | {_atual(store, base_id)}
    sobras = [t for t in _tabelas(con, base_id) if t not in manter]
    for t in sobras:
        con.execute(f'DROP TABLE "{t}"')
    return sobras
