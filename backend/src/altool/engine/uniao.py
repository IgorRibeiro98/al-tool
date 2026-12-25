"""Junta várias bases do mesmo lado numa tabela só, para conciliar vários períodos de uma vez.

O motor não muda: ele continua lendo uma tabela por lado.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass

import duckdb

from .sql_valores import usa_ponto_milhar, valor_sql

TITULO_ORIGEM, TITULO_PERIODO = "Base de origem", "Período da base"


@dataclass(frozen=True)
class Parte:
    base_id: int
    nome: str
    periodo: str | None
    tabela: str


def colunas_extras(existentes: Iterable[str]) -> tuple[str, str]:
    """Nomes internos de (Base de origem, Período da base), sem repetir os das bases."""
    usados = set(existentes)

    def livre(nome: str) -> str:
        n, alvo = 1, nome
        while alvo in usados:
            n += 1
            alvo = f"{nome}_{n}"
        return alvo

    return livre("base_de_origem"), livre("periodo_da_base")


def _literal(texto: str | None) -> str:
    return "NULL::VARCHAR" if texto is None else "'" + texto.replace("'", "''") + "'"


def unir_bases(
    con: duckdb.DuckDBPyConnection, partes: Sequence[Parte], destino: str,
    valores: Collection[str] = (),
) -> dict[str, list[str]]:
    """Cria `destino` com as linhas das partes, na ordem dada, casando as colunas pelo nome.

    Devolve {coluna: [nomes das bases que não a têm]}; ali ela fica vazia. `valores`: colunas de
    dinheiro. Se uma base escreve mil como "1.234" e outra não, juntar os textos mudaria a
    leitura; por isso os números dessa base são gravados já lidos.
    """
    colunas = {p.tabela: [d[0] for d in con.execute(f'SELECT * FROM "{p.tabela}" LIMIT 0').description]
               for p in partes}
    todas = list(dict.fromkeys(c for p in partes for c in colunas[p.tabela]))
    origem, periodo = colunas_extras(todas)

    def campo(parte: Parte, c: str) -> str:
        if c not in colunas[parte.tabela]:
            return f'NULL::VARCHAR AS "{c}"'
        ref = f'"{c}"'
        if c in valores and usa_ponto_milhar(con, parte.tabela, c):
            return f"COALESCE(CAST({valor_sql(ref, ponto_milhar=True)} AS VARCHAR), {ref}) AS {ref}"
        return ref

    con.execute(f'DROP TABLE IF EXISTS "{destino}"')
    # A ordem se mantém sem ORDER BY, que não cabe na memória com 200 colunas.
    for i, p in enumerate(partes):
        campos = ", ".join(campo(p, c) for c in todas)
        con.execute(
            f'{"INSERT INTO" if i else "CREATE TABLE"} "{destino}" {"" if i else "AS"} '
            f'SELECT {campos}, {_literal(p.nome)} AS "{origem}", {_literal(p.periodo)} AS "{periodo}" '
            f'FROM "{p.tabela}"')
    return {c: fora for c in todas
            if (fora := [p.nome for p in partes if c not in colunas[p.tabela]])}
