"""As sugestões para as colunas a *escolher*, com valores de exemplo de cada uma.

Ler os valores demora nas bases grandes. Por isso o que vem dos metadados é juntado antes, em
`ASugerir` (`services.conferencia_de_nomes`), e aqui só se lê a tabela de cada base.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

import duckdb

from ..domain.nomes_de_coluna import MAX_SUGESTOES, Coluna, ordenar
from ..engine.data_store import DuckDBStore
from ..engine.pipeline import indicador_sql
from ..engine.sql_valores import usa_ponto_milhar, vazio_sql
from ..metadata.store import MetadataStore
from . import colunas_valor
from .busca import como_na_tela_sql

_log = logging.getLogger(__name__)

# Os valores de exemplo de uma sugestão: até tantos, distintos, das primeiras linhas.
_EXEMPLOS = 3
_LINHAS_DE_EXEMPLO = 1000


@dataclass(frozen=True)
class ASugerir:
    """As linhas a *escolher* de uma base, com o que os metadados dizem para sugerir depois."""

    base: dict[str, Any]
    leituras: int
    planilha: list[Coluna]
    titulos: dict[str, str]  # por nome, o que a tela mostra de cada coluna da planilha
    linhas: list[tuple[dict[str, Any], tuple[str, ...]]]  # (linha da resposta, candidatas)
    cancelamento: str  # os valores de cancelada e de válida da regra, separados por vírgula


def leituras(store: MetadataStore, base_id: int) -> int | None:
    """Quantas vezes a base foi lida; None se ela não existe."""
    row = store.query_one("SELECT leituras FROM bases WHERE id=?", (base_id,))
    return int(row["leituras"]) if row else None


def sugerir(store: MetadataStore, data: DuckDBStore, a_sugerir: list[ASugerir]) -> None:
    """Põe nas linhas de `conferir` as sugestões, com os valores de exemplo.

    Ler os valores demora nas bases grandes: chame fora da transação dos metadados. Da base que
    foi excluída ou lida de novo nesse meio tempo, as linhas ficam sem sugestão; de outro erro
    de consulta também, e ele é registrado.
    """
    if not a_sugerir:
        return
    with data.ler() as con:
        for s in a_sugerir:
            try:
                sugestoes = _sugestoes(con, s)
            except duckdb.OutOfMemoryException:
                raise  # a API tem a resposta própria para ela
            except duckdb.Error:
                # O erro pode ter invalidado a transação: as outras bases precisam de outra.
                con.execute("ROLLBACK")
                con.execute("BEGIN TRANSACTION READ ONLY")
                existe = con.execute(
                    "SELECT 1 FROM information_schema.tables WHERE table_name=?",
                    [s.base["tabela"]]).fetchone()
                if existe and leituras(store, s.base["id"]) == s.leituras:
                    _log.exception("Sugestões não lidas da base %s", s.base["id"])
                continue
            if leituras(store, s.base["id"]) == s.leituras:
                for (linha, _), lista in zip(s.linhas, sugestoes):
                    linha["sugestoes"] = lista


def _sugestoes(con: duckdb.DuckDBPyConnection, s: ASugerir) -> list[list[dict[str, Any]]]:
    """As sugestões de cada linha de `s`, na ordem delas."""
    tabela, nomes = s.base["tabela"], [c.nome for c in s.planilha]
    papeis = {linha["papel"] for linha, _ in s.linhas}
    dinheiro = (set(colunas_valor.parecem_dinheiro(con, tabela, nomes))
                if papeis & {"valor", "soma"} else set())
    cancelam = (_com_os_valores(con, tabela, nomes, s.cancelamento)
                if "cancelamento" in papeis else set())
    passam = {"valor": dinheiro, "soma": dinheiro, "cancelamento": cancelam}
    ordens = [ordenar(linha["titulo"], s.planilha, primeiro=candidatas,
                      passam=passam.get(linha["papel"]))[:MAX_SUGESTOES]
              for linha, candidatas in s.linhas]

    sugeridas = list(dict.fromkeys(c for ordem in ordens for c in ordem))
    if not papeis & {"valor", "soma"}:  # senão, já se sabe de todas
        dinheiro = set(colunas_valor.parecem_dinheiro(con, tabela, sugeridas))
    exemplos = {c: _exemplos(con, tabela, c, valor=c in dinheiro) for c in sugeridas}
    return [[{"coluna": c, "titulo": s.titulos[c], "exemplos": exemplos[c]}
             for c in ordem] for ordem in ordens]


def _com_os_valores(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: list[str], valores: str
) -> set[str]:
    """Das `colunas`, as que em alguma linha têm um dos `valores` do indicador de cancelamento."""
    achadas = set()
    for c in colunas:
        sql, params = indicador_sql(f'"{c}"', valores)
        # Só nos distintos: normalizar cada linha de todas as colunas demora várias vezes mais.
        distintos = f'SELECT DISTINCT "{c}" FROM "{tabela}"'
        r = con.execute(f"SELECT bool_or({sql}) FROM ({distintos})", params).fetchone()
        if r and r[0]:
            achadas.add(c)
    return achadas


def _exemplos(
    con: duckdb.DuckDBPyConnection, tabela: str, coluna: str, *, valor: bool
) -> list[str]:
    """Os primeiros valores distintos e não vazios, na ordem da planilha, como a tela os escreve."""
    ref = f'"{coluna}"'
    # Apelidos com espaço, que nenhum cabeçalho dá: um nome de coluna como "v" ou "n" tomaria o
    # lugar do apelido, aqui ou dentro de `como_na_tela_sql`.
    celula, linha = '"a celula"', '"a linha"'
    texto = como_na_tela_sql(
        celula, valor=valor, ponto_milhar=valor and usa_ponto_milhar(con, tabela, coluna))
    primeiras = (f'SELECT {ref} AS {celula}, rowid AS {linha} FROM "{tabela}" '
                 f"WHERE rowid < {_LINHAS_DE_EXEMPLO}")
    return [r[0] for r in con.execute(
        f"SELECT {texto} FROM ({primeiras}) WHERE NOT {vazio_sql(celula)} "
        f"GROUP BY 1 ORDER BY min({linha}) LIMIT {_EXEMPLOS}").fetchall()]
