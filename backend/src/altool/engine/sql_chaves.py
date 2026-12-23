"""`domain.chaves` em SQL."""

from __future__ import annotations

from typing import Sequence

from ..domain import chaves as c
from .sql_valores import valor_sql, vazio_sql


def _texto_sql(ref: str) -> str:
    s = f"upper(trim(regexp_replace(CAST({ref} AS VARCHAR), '{c.ESPACOS}', ' ', 'g')))"

    def parte_data(n: int) -> str:
        return f"lpad(regexp_extract({s}, '{c.DATA_BR}', {n}), 2, '0')"

    return (
        f"CASE WHEN {s} IN ('', 'NULL') THEN NULL "
        f"WHEN regexp_full_match({s}, '[0-9]+') THEN COALESCE(NULLIF(ltrim({s}, '0'), ''), '0') "
        f"WHEN regexp_full_match({s}, '{c.DATA_ISO}') THEN {s}[1:10] "
        f"WHEN regexp_full_match({s}, '{c.DATA_BR}') THEN "
        f"regexp_extract({s}, '{c.DATA_BR}', 3) || '-' || {parte_data(2)} || '-' || {parte_data(1)} "
        f"ELSE {s} END"
    )


def parte_sql(ref: str, *, valor: bool = False, ponto_milhar: bool = False) -> str:
    texto = _texto_sql(ref)
    if not valor:
        return f"({texto})"
    n = f"(CASE WHEN {vazio_sql(ref)} THEN 0.0 ELSE {valor_sql(ref, ponto_milhar=ponto_milhar)} END)"
    return (
        f"(CASE WHEN {n} IS NULL THEN {texto} WHEN round({n}, 2) = 0 THEN '0' "
        f"ELSE replace(regexp_replace(printf('%.2f', round({n}, 2)), '\\.?0+$', ''), '.', ',') END)"
    )


def chave_sql(
    cols: Sequence[str], *, alias: str = "", valores: Sequence[bool] = (),
    milhar: Sequence[bool] = (),
) -> str:
    """Partes normalizadas unidas por "_"; NULL se qualquer uma estiver vazia."""
    if not cols:
        raise ValueError("chave precisa de ao menos uma coluna")
    pref = f"{alias}." if alias else ""
    return " || '_' || ".join(
        parte_sql(
            f'{pref}"{col}"',
            valor=i < len(valores) and valores[i],
            ponto_milhar=i < len(milhar) and milhar[i],
        )
        for i, col in enumerate(cols)
    )
