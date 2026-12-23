"""Avisos de qualidade tirados do resultado de uma conciliação."""

from __future__ import annotations

import json

import duckdb

from ..domain.avisos import ALERTA, ERRO, MAX_EXEMPLOS, Aviso, numero
from ..domain.constants import GROUP_SEM_CHAVE, GROUP_VALOR_ILEGIVEL


def _reais(v: float) -> str:
    return f"{v:,.2f}".translate(str.maketrans(",.", ".,"))


def _exemplos(
    con: duckdb.DuckDBPyConnection, result: str, grupo: str, value_col_a: str, value_col_b: str
) -> list[dict[str, object]]:
    """Primeiras linhas do grupo: lado, chaves e o valor como está na planilha."""
    cols = [d[0] for d in con.execute(f'SELECT * FROM "{result}" LIMIT 0').description]
    chaves = ", ".join(f'"{c}"' for c in cols if c.startswith("CHAVE_")) or "NULL"
    rows = con.execute(
        f'SELECT origem, COALESCE({chaves}, NULL), COALESCE(a_values, b_values) FROM "{result}" '
        f"WHERE grupo = ? ORDER BY origem, row_id LIMIT {MAX_EXEMPLOS}", [grupo],
    ).fetchall()
    out: list[dict[str, object]] = []
    for lado, chave, dados in rows:
        campos = json.loads(dados)
        valor = campos.pop(value_col_a if lado == "A" else value_col_b, None)
        partes = "; ".join(f"{k}: {v}" for k, v in campos.items() if v not in (None, ""))
        out.append({"lado": lado, "chave": chave, "valor": valor, "dados": partes or None})
    return out


def avisos_do_resultado(
    con: duckdb.DuckDBPyConnection, result: str, *, value_col_a: str, value_col_b: str
) -> list[Aviso]:
    contagem = {
        (r[0], r[1]): (int(r[2]), float(r[3] or 0))
        for r in con.execute(
            "SELECT grupo, origem, count(*), sum(CASE origem WHEN 'A' THEN value_a ELSE value_b END) "
            f'FROM "{result}" WHERE grupo IN (?, ?) GROUP BY 1, 2',
            [GROUP_VALOR_ILEGIVEL, GROUP_SEM_CHAVE],
        ).fetchall()
    }

    def por_lado(grupo: str, *, soma: bool) -> str:
        return "; ".join(
            f"Base {lado}: {numero(n)}" + (f" (soma {_reais(s)})" if soma else "")
            for lado in "AB" for n, s in [contagem.get((grupo, lado), (0, 0.0))] if n
        )

    avisos: list[Aviso] = []
    for grupo, codigo, severidade, texto, soma in (
        (GROUP_VALOR_ILEGIVEL, "VALOR_ILEGIVEL", ERRO,
         "linha(s) com valor que não é um número ficaram fora da conciliação.", False),
        (GROUP_SEM_CHAVE, "SEM_CHAVE", ALERTA,
         "linha(s) sem nenhuma chave preenchida não puderam ser comparadas.", True),
    ):
        total = sum(contagem.get((grupo, lado), (0, 0.0))[0] for lado in "AB")
        if total:
            avisos.append(Aviso(
                codigo, severidade, f"{numero(total)} {texto} {por_lado(grupo, soma=soma)}.", total,
                _exemplos(con, result, grupo, value_col_a, value_col_b)))
    return avisos
