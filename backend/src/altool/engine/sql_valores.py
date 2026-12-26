"""`domain.valores` em SQL. `ref` é uma expressão já com aspas, ex.: 'b."valor"'."""

from __future__ import annotations

from collections.abc import Sequence

import duckdb

from ..domain import valores as v


def _limpo(ref: str) -> str:
    return f"regexp_replace(upper(CAST({ref} AS VARCHAR)), '{v.SUJEIRA}', '', 'g')"


def vazio_sql(ref: str) -> str:
    vazios = ", ".join(f"'{x}'" for x in v.VAZIOS)
    return f"(COALESCE({_limpo(ref)}, '') IN ({vazios}))"


def valor_sql(ref: str, *, ponto_milhar: bool = False) -> str:
    """DOUBLE, ou NULL se vazio ou ilegível."""
    t = _limpo(ref)
    d = rf"regexp_replace({t}, '{v.SINAL}', '\1\2\3')"
    br = v.MILHAR_BR_CURTO if ponto_milhar else v.MILHAR_BR
    return (
        f"(CASE WHEN regexp_full_match({t}, '{v.NEGATIVO}') THEN -1.0 ELSE 1.0 END * CASE "
        f"WHEN regexp_full_match({d}, '{v.MILHAR_US}') "
        f"THEN TRY_CAST(replace({d}, ',', '') AS DOUBLE) "
        f"WHEN regexp_full_match({d}, '{br}') "
        f"THEN TRY_CAST(replace(replace({d}, '.', ''), ',', '.') AS DOUBLE) "
        f"WHEN regexp_full_match({d}, '{v.VIRGULA_DECIMAL}') "
        f"THEN TRY_CAST(replace({d}, ',', '.') AS DOUBLE) "
        f"WHEN regexp_full_match({d}, '{v.PONTO_DECIMAL}') THEN TRY_CAST({d} AS DOUBLE) END)"
    )


def ilegivel_sql(ref: str, *, ponto_milhar: bool = False) -> str:
    """Tem conteúdo, mas não é um número que o app entenda."""
    return f"(NOT {vazio_sql(ref)} AND {valor_sql(ref, ponto_milhar=ponto_milhar)} IS NULL)"


def valor_ou_zero_sql(ref: str, *, ponto_milhar: bool = False) -> str:
    """`valor_sql`, com o vazio valendo zero, como na soma da conciliação. NULL só se ilegível.

    Lê antes as escritas mais comuns, com menos expressões: numa base larga, é o que mais demora.
    """
    decimais = r"\.\d{0,2}" if ponto_milhar else r"\.\d*"  # com três, pode ser milhar
    return (
        f"COALESCE(CASE WHEN {ref} IS NULL OR CAST({ref} AS VARCHAR) IN ('', '-') THEN 0.0 "
        f"WHEN regexp_full_match(CAST({ref} AS VARCHAR), '-?\\d+({decimais})?') "
        f"THEN TRY_CAST({ref} AS DOUBLE) "
        f"WHEN regexp_full_match(CAST({ref} AS VARCHAR), "
        r"'-?(\d{1,3}(\.\d{3})+|\d+),\d+') "
        f"THEN TRY_CAST(replace(replace(CAST({ref} AS VARCHAR), '.', ''), ',', '.') AS DOUBLE) "
        f"END, {valor_sql(ref, ponto_milhar=ponto_milhar)}, "
        f"CASE WHEN {vazio_sql(ref)} THEN 0.0 END)"
    )


def usa_ponto_milhar(con: duckdb.DuckDBPyConnection, tabela: str, coluna: str) -> bool:
    """Na coluna, "1.234" é 1234?

    Sim quando ela escreve decimal com vírgula e nunca com ponto. Se há também "87.35", o ponto
    é decimal (célula numérica do Excel) e "10.125" não pode virar dez mil.
    """
    t = _limpo(f'"{coluna}"')
    d = rf"regexp_replace({t}, '{v.SINAL}', '\1\2\3')"
    row = con.execute(
        "SELECT COALESCE(bool_or("
        f"regexp_full_match({d}, '(\\d{{1,3}}(\\.\\d{{3}})+|\\d*),\\d+')), false) "
        "AND NOT COALESCE(bool_or("
        f"regexp_full_match({d}, '\\d*\\.(\\d{{1,2}}|\\d{{4,}})')), false) "
        f'FROM "{tabela}"'
    ).fetchone()
    return bool(row and row[0])


def usam_ponto_milhar(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: Sequence[str]
) -> list[str]:
    """As `colunas` em que `usa_ponto_milhar`, sem ler por inteiro as que não têm vírgula.

    Sem vírgula a resposta é sempre não, e procurar uma, em todas de uma vez, é bem mais rápido.
    """
    if not colunas:
        return []
    com_virgula = con.execute("SELECT " + ", ".join(
        f"bool_or(contains(CAST(\"{c}\" AS VARCHAR), ','))" for c in colunas)
        + f' FROM "{tabela}"').fetchone() or ()
    return [c for c, tem in zip(colunas, com_virgula, strict=True)
            if tem and usa_ponto_milhar(con, tabela, c)]
