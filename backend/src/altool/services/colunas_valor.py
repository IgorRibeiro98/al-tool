"""Coluna de valor da base e as colunas que o app deriva dela.

A ata pede `ABS` e `Inverter` em todas as bases, sempre. `ABS` é o valor sem sinal; `Inverter`
mantém o valor na Base A (contábil) e troca o sinal na Base B (fiscal).

`base_columns.derivada` marca as colunas criadas aqui ("ABS"/"INVERTER"). As manuais, criadas
pelos botões da tela, têm o título igual ao nome interno e continuam do usuário.

Nada é apagado da tabela: uma conciliação antiga ou uma chave pode usar a coluna.
"""

from __future__ import annotations

import sqlite3
from typing import Any

import duckdb

from ..engine.data_store import DuckDBStore
from ..engine.db import transacao
from ..engine.sql_valores import ilegivel_sql, usa_ponto_milhar, valor_sql, vazio_sql
from ..metadata.store import MetadataStore
from . import versoes

ABS = "ABS"
INVERTER = "INVERTER"
_TITULOS = {ABS: "ABS", INVERTER: "Inverter"}
# Na Base A o nome é outro de propósito: `inverter_x` já é a coluna manual, que troca o sinal
# também na A. Uma configuração que a usa não pode receber outra coisa com o mesmo nome.
_PREFIXO_INVERTER = {"CONTABIL": "inverter_a_", "FISCAL": "inverter_"}

_AMOSTRA = 10_000
_NOMES_PROVAVEIS = ("valor", "montante")


def _tabela(store: MetadataStore, base_id: int) -> str:
    row = store.query_one("SELECT tabela_sqlite FROM bases WHERE id=?", (base_id,))
    if row is None or not row["tabela_sqlite"]:
        raise ValueError("base não ingerida")
    return str(row["tabela_sqlite"])


def _listadas(store: MetadataStore, base_id: int) -> dict[str, dict[str, Any]]:
    return {str(r["sqlite_name"]): dict(r) for r in store.query_all(
        "SELECT * FROM base_columns WHERE base_id=? ORDER BY col_index", (base_id,))}


def _expressao(ref: str, op: str, *, troca_sinal: bool, ponto_milhar: bool) -> str:
    """Número como texto. Um valor ilegível fica como está, para não virar zero ao conciliar."""
    n = valor_sql(ref, ponto_milhar=ponto_milhar)
    n = f"abs({n})" if op == ABS else (f"0.0 - {n}" if troca_sinal else f"0.0 + {n}")
    return (f"COALESCE(CAST({n} AS VARCHAR), "
            f"CASE WHEN {ilegivel_sql(ref, ponto_milhar=ponto_milhar)} THEN {ref} END)")


def _gravar(
    store: MetadataStore, con: duckdb.DuckDBPyConnection, base_id: int, nome: str, expr: str,
    *, derivada: str | None,
) -> str:
    """Grava `expr` na coluna `nome`, ou em `nome_2`… se o nome é de outra coisa.

    Só altera uma coluna existente se ela é do mesmo dono (`derivada`); e, se uma conciliação já
    usa a tabela, altera uma cópia.
    """
    tabela, listadas = _tabela(store, base_id), _listadas(store, base_id)
    existentes = {d[0] for d in con.execute(f'SELECT * FROM "{tabela}" LIMIT 0').description}
    n, alvo = 1, nome
    while alvo in existentes:
        col = listadas.get(alvo)
        if col is None or col["derivada"] or col["excel_name"] == alvo:  # não veio da planilha
            difere = con.execute(
                f'SELECT 1 FROM "{tabela}" WHERE '
                f"CASE WHEN \"{alvo}\" = '-0.0' THEN '0.0' ELSE \"{alvo}\" END "
                f"IS DISTINCT FROM {expr} LIMIT 1").fetchone()
            if not difere:
                return alvo
            if col is not None and col["derivada"] == derivada:
                tabela = versoes.tabela_para_alterar(store, con, base_id)
                con.execute(f'UPDATE "{tabela}" SET "{alvo}" = {expr}')
                return alvo
        n += 1
        alvo = f"{nome}_{n}"
    with transacao(con):  # quem lê não pode ver a coluna ainda vazia
        con.execute(f'ALTER TABLE "{tabela}" ADD COLUMN "{alvo}" VARCHAR')
        con.execute(f'UPDATE "{tabela}" SET "{alvo}" = {expr}')
    return alvo


def _listar(
    tx: sqlite3.Connection, base_id: int, nome: str, titulo: str, derivada: str | None
) -> None:
    """Põe a coluna na lista da base, já como monetária."""
    if derivada:
        tx.execute("UPDATE base_columns SET excel_name=?, derivada=?, is_monetary=1 "
                   "WHERE base_id=? AND sqlite_name=?", (titulo, derivada, base_id, nome))
    tx.execute(
        "INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name, is_monetary, "
        "derivada) SELECT ?, (SELECT coalesce(max(col_index), 0) + 1 FROM base_columns WHERE "
        "base_id=?), ?, ?, 1, ? WHERE NOT EXISTS "
        "(SELECT 1 FROM base_columns WHERE base_id=? AND sqlite_name=?)",
        (base_id, base_id, titulo, nome, derivada, base_id, nome))


def criar_manual(
    store: MetadataStore, data: DuckDBStore, base_id: int, coluna: str, op: str
) -> tuple[str, bool]:
    """Botão da tela: `abs_x` ou `inverter_x`, esta sempre com o sinal trocado.

    Devolve o nome da cópia e se ela já estava na lista da base.
    """
    listadas = _listadas(store, base_id)
    if coluna not in listadas:
        raise ValueError(f"coluna inexistente na base: {coluna}")
    with data.use() as con:
        pm = usa_ponto_milhar(con, _tabela(store, base_id), coluna)
        nome = _gravar(store, con, base_id, f"{op.lower()}_{coluna}",
                       _expressao(f'"{coluna}"', op, troca_sinal=True, ponto_milhar=pm),
                       derivada=None)
    with store.tx() as tx:
        _listar(tx, base_id, nome, nome, None)
        versoes.mudou(tx, base_id)
    return nome, nome in listadas


def _fonte(coluna: str, listadas: dict[str, dict[str, Any]]) -> str:
    """De `abs_x` ou `inverter_x` chega a `x`, para não derivar uma derivada."""
    for prefixo in ("abs_", "inverter_a_", "inverter_"):
        resto = coluna.removeprefix(prefixo)
        if resto != coluna and resto in listadas:
            return resto
    return coluna


def definir(store: MetadataStore, data: DuckDBStore, base_id: int, coluna: str) -> None:
    """Define a coluna de valor da base e cria `ABS` e `Inverter` a partir dela."""
    listadas = _listadas(store, base_id)
    coluna = _fonte(coluna, listadas)
    if coluna not in listadas:
        raise ValueError(f"coluna inexistente na base: {coluna}")
    base = store.query_one("SELECT tipo FROM bases WHERE id=?", (base_id,))
    tipo = str(base["tipo"]) if base else "FISCAL"
    nomes = {ABS: f"abs_{coluna}", INVERTER: _PREFIXO_INVERTER.get(tipo, "inverter_") + coluna}

    with data.use() as con:
        pm = usa_ponto_milhar(con, _tabela(store, base_id), coluna)
        for op, nome in nomes.items():
            nomes[op] = _gravar(
                store, con, base_id, nome,
                _expressao(f'"{coluna}"', op, troca_sinal=tipo != "CONTABIL", ponto_milhar=pm),
                derivada=op)
    with store.tx() as tx:  # uma só: a lista nunca aparece com a marca nova e as colunas de antes
        # As da escolha anterior saem da lista, mas continuam na tabela.
        tx.execute("DELETE FROM base_columns WHERE base_id=? AND derivada IS NOT NULL "
                   "AND sqlite_name NOT IN (?, ?)", (base_id, *nomes.values()))
        tx.execute("UPDATE base_columns SET is_monetary=1 WHERE base_id=? AND sqlite_name=?",
                   (base_id, coluna))
        tx.execute("UPDATE bases SET coluna_valor=?, updated_at=datetime('now') WHERE id=?",
                   (coluna, base_id))
        # O aviso pede para escolher, e isso acabou de ser feito.
        tx.execute("DELETE FROM avisos WHERE escopo='base' AND escopo_id=? "
                   "AND codigo='COLUNA_VALOR_AUSENTE'", (base_id,))
        usados = {str(x["excel_name"] or "").strip().casefold()
                  for x in _listadas(store, base_id).values()
                  if x["sqlite_name"] not in nomes.values()}
        for op, nome in nomes.items():
            titulo = _TITULOS[op]
            if titulo.casefold() in usados:
                titulo += " (AL-Tool)"
            _listar(tx, base_id, nome, titulo, op)
        versoes.mudou(tx, base_id)


def atual(store: MetadataStore, base_id: int) -> str | None:
    row = store.query_one("SELECT coluna_valor FROM bases WHERE id=?", (base_id,))
    return row["coluna_valor"] if row else None


def garantir(
    store: MetadataStore, data: DuckDBStore, base_id: int, coluna: str | None
) -> None:
    """Ao conciliar: se ninguém escolheu a coluna de valor, é a da conciliação."""
    listadas = _listadas(store, base_id)
    if coluna and atual(store, base_id) is None and _fonte(coluna, listadas) in listadas:
        definir(store, data, base_id, coluna)


def previstas(store: MetadataStore, base_id: int, coluna: str | None) -> set[str]:
    """As colunas que `garantir` ainda vai criar, com os nomes que terão."""
    listadas = _listadas(store, base_id)
    if not coluna or atual(store, base_id) is not None:
        return set()
    fonte = _fonte(coluna, listadas)
    if fonte not in listadas:
        return set()
    base = store.query_one("SELECT tipo FROM bases WHERE id=?", (base_id,))
    prefixo = _PREFIXO_INVERTER.get(str(base["tipo"]) if base else "", "inverter_")
    return {f"abs_{fonte}", f"{prefixo}{fonte}"}


def recalcular(
    store: MetadataStore, data: DuckDBStore, base_id: int, alteradas: list[str]
) -> None:
    """Depois de uma atribuição: refaz `ABS` e `Inverter` se a coluna de valor mudou."""
    coluna = atual(store, base_id)
    if coluna and coluna in alteradas:
        definir(store, data, base_id, coluna)


def sugerir(store: MetadataStore, data: DuckDBStore, base_id: int) -> list[str]:
    """Colunas que parecem dinheiro, numa amostra: 95% de números e algum com centavos.

    Alíquota, peso e quantidade também passam: serve para sugerir, não para decidir.
    """
    tabela = _tabela(store, base_id)
    listadas = _listadas(store, base_id)
    cols = [n for n in listadas if _fonte(n, listadas) == n]
    if not cols:
        return []
    partes = []
    for c in cols:
        ref = f't."{c}"'
        n = valor_sql(ref)
        partes.append(f"count(*) FILTER (NOT {vazio_sql(ref)}), count({n}), "
                      f"COALESCE(bool_or({n} <> trunc({n})), false)")
    with data.use() as con:
        total = con.execute(f'SELECT count(*) FROM "{tabela}"').fetchone()[0]  # type: ignore[index]
        passo = max(1, total // _AMOSTRA)
        r = con.execute(f'SELECT {", ".join(partes)} FROM (SELECT * FROM "{tabela}" '
                        f"WHERE rowid % {passo} = 0) t").fetchone() or ()
    boas = [c for i, c in enumerate(cols)
            if r[3 * i] and r[3 * i + 1] >= 0.95 * r[3 * i] and r[3 * i + 2]]
    return sorted(boas, key=lambda c: not any(p in c for p in _NOMES_PROVAVEIS))
