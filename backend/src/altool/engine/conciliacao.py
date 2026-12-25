"""Conciliação A×B — motor set-based em DuckDB, resultado nível-linha.

  1. Prepara cada base uma vez: valor lido, chaves normalizadas e marcas anteriores às chaves
     (estorno, cancelamento, valor ilegível).
  2. Três passadas sobre as linhas livres; em cada uma, as chaves na ordem configurada:
     a) grupos que zeram; b) diferença dentro do limite; c) qualquer outra diferença.
     Assim uma chave mais precisa zera antes que outra trave a linha com diferença, e a ordem
     das chaves não muda o que concilia.
  3. O que sobra não foi encontrado; sem nenhuma chave válida, o grupo é "Sem chave".

A classificação de um grupo é `domain.matching.classify_group`; os testes comparam as duas.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Sequence

import duckdb
import pyarrow as pa

from ..domain.constants import (
    CHAVE_ESTORNO,
    EPSILON,
    GROUP_ESTORNO,
    GROUP_SEM_CHAVE,
    GROUP_VALOR_ILEGIVEL,
    LABEL_BASE_A_MAIOR,
    LABEL_BASE_B_MAIOR,
    LABEL_CONCILIADO,
    LABEL_DIFF_IMATERIAL,
    LABEL_NOT_FOUND,
    STATUS_CONCILIADO,
    STATUS_FOUND_DIFF,
    STATUS_NAO_AVALIADO,
    STATUS_NOT_FOUND,
)
from .db import partes
from .sql_chaves import chave_sql
from .sql_valores import ilegivel_sql, usa_ponto_milhar, valor_sql

Marcas = dict[int, tuple[str, str]]  # {rowid: (status, grupo)}
Passada = Literal["zera", "imaterial", "diferenca"]


@dataclass(frozen=True)
class KeyDef:
    key_id: str  # identificador da chave (ex.: "CHAVE_1")
    cols_a: Sequence[str]  # colunas da chave na Base A
    cols_b: Sequence[str]  # colunas da chave na Base B
    valores: Sequence[bool] = ()  # por parte: é coluna de valor (compara como número)


def distribuicao_status(
    con: duckdb.DuckDBPyConnection, result: str = "conciliacao_result"
) -> dict[str, int]:
    """Linhas por status (para relatório/telemetria)."""
    rows = con.execute(
        f'SELECT status, count(*) FROM "{result}" GROUP BY 1 ORDER BY 2 DESC'
    ).fetchall()
    return {r[0]: r[1] for r in rows}


def conciliar_multichave(
    con: duckdb.DuckDBPyConnection,
    keys: Sequence[KeyDef],
    *,
    value_col_a: str | None,
    value_col_b: str | None,
    inverter: bool = False,
    limite: float = 0.0,
    table_a: str | None = "base_a",
    table_b: str | None = "base_b",
    marks_a: Marcas | None = None,
    marks_b: Marcas | None = None,
    result: str = "conciliacao_result",
    conciliar: bool = True,
    mostrar_a: Sequence[str] = (),
    mostrar_b: Sequence[str] = (),
) -> int:
    """Concilia e grava `result`: uma linha por linha de A e de B. Retorna o total.

    `value_a`/`value_b` são as somas do grupo; `difference` = A − B. `marks_*` já saem com o
    status dado e não entram nas chaves.

    `conciliar=False` só aplica as marcas: linha que nenhuma etapa avaliou fica sem status, e um
    lado pode faltar (`table_*` None). `mostrar_*`: colunas extras a guardar no JSON da linha.
    """
    if conciliar and not (table_a and table_b):
        raise ValueError("conciliar precisa das duas bases")
    if table_a:
        _preparar(con, "_a", table_a, value_col_a, [(k.cols_a, k.valores) for k in keys], marks_a)
    if table_b:
        _preparar(con, "_b", table_b, value_col_b, [(k.cols_b, k.valores) for k in keys], marks_b,
                  inverter=inverter)
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _res(origem VARCHAR, rid BIGINT, key_id VARCHAR, "
        "status VARCHAR, grupo VARCHAR, chave_valor VARCHAR, value_a DOUBLE, value_b DOUBLE, "
        "difference DOUBLE)"
    )
    passadas: list[Passada] = ["zera", "imaterial", "diferenca"]
    if limite <= EPSILON:
        passadas.remove("imaterial")
    for passada in passadas if conciliar else []:
        for i, kd in enumerate(keys):
            _conciliar_uma_chave(con, i, kd.key_id, passada, limite)

    lados = [
        (origem, t, base, [*(c for cols in chaves for c in cols), *mostrar, *([valor] if valor else [])])
        for origem, t, base, chaves, mostrar, valor in (
            ("A", "_a", table_a, [k.cols_a for k in keys], mostrar_a, value_col_a),
            ("B", "_b", table_b, [k.cols_b for k in keys], mostrar_b, value_col_b)) if base
    ]
    _gravar(con, keys, result, lados, conciliar)
    for t in ("_a", "_b", "_res", "_g"):
        con.execute(f"DROP TABLE IF EXISTS temp.{t}")
    return con.execute(f'SELECT count(*) FROM "{result}"').fetchone()[0]  # type: ignore[index]


def _preparar(
    con: duckdb.DuckDBPyConnection, out: str, table: str, value_col: str | None,
    chaves: Sequence[tuple[Sequence[str], Sequence[bool]]], marcas: Marcas | None,
    *, inverter: bool = False,
) -> None:
    """Tabela temporária (rid, val, status, grupo, k0..kn). `status` preenchido = fora das chaves."""
    milhar = {
        c: usa_ponto_milhar(con, table, c)
        for c in {*([value_col] if value_col else []),
                  *(c for cols, vals in chaves for c, v in zip(cols, vals) if v)}
    }
    val, ilegivel = "0.0", "false"
    if value_col:
        ref, pm = f't."{value_col}"', milhar[value_col]
        val, ilegivel = valor_sql(ref, ponto_milhar=pm), ilegivel_sql(ref, ponto_milhar=pm)
    partes = "".join(
        f", {chave_sql(cols, alias='t', valores=vals, milhar=[milhar.get(c, False) for c in cols])}"
        f" AS k{i}"
        for i, (cols, vals) in enumerate(chaves)
    )
    itens = list((marcas or {}).items())
    con.register("_marcas", pa.table({
        "rid": pa.array([rid for rid, _ in itens], pa.int64()),
        "status": pa.array([m[0] for _, m in itens], pa.string()),
        "grupo": pa.array([m[1] for _, m in itens], pa.string()),
    }))
    con.execute(
        f"CREATE OR REPLACE TEMP TABLE {out} AS "
        f"SELECT t.rowid AS rid, {'-1 * ' if inverter else ''}{val} AS val, "
        f"{ilegivel} AS ilegivel, m.status, m.grupo{partes} "
        f'FROM "{table}" t LEFT JOIN _marcas m ON m.rid = t.rowid'
    )
    con.unregister("_marcas")
    con.execute(
        f"UPDATE {out} SET status = '{STATUS_NAO_AVALIADO}', grupo = '{GROUP_VALOR_ILEGIVEL}' "
        "WHERE ilegivel AND status IS NULL"
    )
    # Vazio vale zero; ilegível continua sem valor (NULL).
    con.execute(f"UPDATE {out} SET val = 0 WHERE val IS NULL AND NOT ilegivel")


def _conciliar_uma_chave(
    con: duckdb.DuckDBPyConnection, i: int, key_id: str, passada: Passada, limite: float
) -> None:
    """Casa as linhas livres pela chave `i`, só nos grupos que a passada aceita."""
    status, grupo, filtro = {
        "zera": (STATUS_CONCILIADO, f"'{LABEL_CONCILIADO}'", f"abs(diff) <= {EPSILON!r}"),
        "imaterial": (STATUS_FOUND_DIFF, f"'{LABEL_DIFF_IMATERIAL}'", f"abs(diff) <= {limite!r}"),
        "diferenca": (
            STATUS_FOUND_DIFF,
            f"CASE WHEN diff > 0 THEN '{LABEL_BASE_A_MAIOR}' ELSE '{LABEL_BASE_B_MAIOR}' END",
            "true",
        ),
    }[passada]

    def somas(t: str) -> str:
        return (f"(SELECT k{i} AS chave, round(sum(val), 6) AS soma FROM {t} "
                f"WHERE status IS NULL AND k{i} IS NOT NULL GROUP BY 1)")

    con.execute(
        "CREATE OR REPLACE TEMP TABLE _g AS SELECT * FROM ("
        "SELECT a.chave, a.soma AS soma_a, b.soma AS soma_b, round(a.soma - b.soma, 6) AS diff "
        f"FROM {somas('_a')} a JOIN {somas('_b')} b USING (chave)) WHERE {filtro}"
    )
    for origem, t in (("A", "_a"), ("B", "_b")):
        con.execute(
            f"INSERT INTO _res SELECT '{origem}', t.rid, ?, '{status}', {grupo}, g.chave, "
            f"g.soma_a, g.soma_b, g.diff FROM {t} t JOIN _g g ON t.k{i} = g.chave "
            "WHERE t.status IS NULL", [key_id],
        )
        con.execute(
            f"UPDATE {t} SET status = '{status}', grupo = '' FROM _g g "
            f"WHERE {t}.k{i} = g.chave AND {t}.status IS NULL"
        )


def _gravar(
    con: duckdb.DuckDBPyConnection, keys: Sequence[KeyDef], result: str,
    lados: Sequence[tuple[str, str, str, Sequence[str]]], conciliar: bool,
) -> None:
    """Junta casadas, marcadas e sem par às CHAVE_n e ao JSON da linha original.

    `lados`: (origem, tabela preparada, tabela da base, colunas do JSON).
    """
    tem_chave = " OR ".join(f"t.k{i} IS NOT NULL" for i in range(len(keys))) or "false"
    chaves = "".join(
        ', t.k{} AS "{}"'.format(i, k.key_id.replace('"', '""')) for i, k in enumerate(keys))

    def lado(origem: str, t: str, base: str, cols: Sequence[str], faixa: tuple[int, int]) -> str:
        campos = ", ".join(f'"{c}" := b."{c}"' for c in dict.fromkeys(cols))
        dados = f"to_json(struct_pack({campos}))"
        # Sem par: o valor da própria linha, no seu lado. Marcada: idem, sem diferença.
        va, vb = ("t.val", "0") if origem == "A" else ("0", "t.val")
        dif = "t.val" if origem == "A" else "-t.val"
        # Sem conciliar, ninguém procurou: não é "não encontrado".
        resto_status, resto_grupo, resto_dif = (
            (f"'{STATUS_NOT_FOUND}'", f"CASE WHEN {tem_chave} THEN '{LABEL_NOT_FOUND}' "
             f"ELSE '{GROUP_SEM_CHAVE}' END", f"round({dif}, 6)")
            if conciliar else ("NULL", "NULL", "NULL"))
        return (
            f"SELECT '{origem}' AS origem, t.rid AS row_id, "
            f"CASE WHEN r.rid IS NULL AND t.grupo = '{GROUP_ESTORNO}' THEN '{CHAVE_ESTORNO}' "
            f"ELSE r.key_id END AS key_id, "
            f"COALESCE(r.status, t.status, {resto_status}) AS status, "
            f"CASE WHEN r.rid IS NOT NULL THEN r.grupo WHEN t.status IS NOT NULL THEN t.grupo "
            f"ELSE {resto_grupo} END AS grupo, "
            f"r.chave_valor, "
            f"CASE WHEN r.rid IS NOT NULL THEN r.value_a ELSE round({va}, 6) END AS value_a, "
            f"CASE WHEN r.rid IS NOT NULL THEN r.value_b ELSE round({vb}, 6) END AS value_b, "
            f"CASE WHEN r.rid IS NOT NULL THEN r.difference WHEN t.status IS NOT NULL THEN 0 "
            f"ELSE {resto_dif} END AS difference{chaves}, "
            f"{dados if origem == 'A' else 'NULL'} AS a_values, "
            f"{dados if origem == 'B' else 'NULL'} AS b_values "
            f'FROM {t} t JOIN "{base}" b ON b.rowid = t.rid '
            f"LEFT JOIN _res r ON r.origem = '{origem}' AND r.rid = t.rid "
            f"AND r.rid >= {faixa[0]} AND r.rid < {faixa[1]} "
            f"WHERE t.rid >= {faixa[0]} AND t.rid < {faixa[1]} "
            f"AND b.rowid >= {faixa[0]} AND b.rowid < {faixa[1]}"
        )

    faixas = [[(x, faixa) for faixa in partes(con, x[2], colunas=10 + len(keys) + len(x[3]))]
              for x in lados]
    # Base comum: tudo num comando só, que é mais rápido. Grande: um lado por vez, em partes, porque
    # as junções e a ordenação dos dois lados não cabem na memória ao mesmo tempo.
    grupos = ([[x] for do_lado in faixas for x in do_lado] if any(len(f) > 1 for f in faixas)
              else [[x for do_lado in faixas for x in do_lado]])
    con.execute(f'DROP TABLE IF EXISTS "{result}"')
    con.begin()
    try:
        con.execute(f'CREATE TABLE "{result}" AS '
                    + " UNION ALL ".join(lado(*x, (0, 0)) for x in lados))
        for grupo in filter(None, grupos):
            con.execute(f'INSERT INTO "{result}" SELECT * FROM ('
                        + " UNION ALL ".join(lado(*x, faixa) for x, faixa in grupo)
                        + ") ORDER BY origem, row_id")
    except BaseException:
        con.rollback()
        raise
    con.commit()
