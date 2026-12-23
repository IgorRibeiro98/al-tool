"""`domain.valores` em SQL. `ref` é uma expressão já com aspas, ex.: 'b."valor"'."""

from __future__ import annotations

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


def usa_ponto_milhar(con: duckdb.DuckDBPyConnection, tabela: str, coluna: str) -> bool:
    """Na coluna, "1.234" é 1234?

    Sim quando ela escreve decimal com vírgula e nunca com ponto. Se há também "87.35", o ponto
    é decimal (célula numérica do Excel) e "10.125" não pode virar dez mil.
    """
    t = _limpo(f'"{coluna}"')
    d = rf"regexp_replace({t}, '{v.SINAL}', '\1\2\3')"
    row = con.execute(
        f"SELECT COALESCE(bool_or(regexp_full_match({d}, '(\\d{{1,3}}(\\.\\d{{3}})+|\\d*),\\d+')), false) "
        f"AND NOT COALESCE(bool_or(regexp_full_match({d}, '\\d*\\.(\\d{{1,2}}|\\d{{4,}})')), false) "
        f'FROM "{tabela}"'
    ).fetchone()
    return bool(row and row[0])
