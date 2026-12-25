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
from ..engine.sql_valores import usa_ponto_milhar, valor_sql, vazio_sql
from ..metadata.store import MetadataStore
from . import colunas_valor
from .busca import como_na_tela_sql

_log = logging.getLogger(__name__)

# Os valores de exemplo de uma sugestão: até tantos, distintos, das primeiras linhas.
_EXEMPLOS = 3
_LINHAS_DE_EXEMPLO = 1000

# Apelidos com espaço, que nenhum cabeçalho dá: um nome de coluna como "v" ou "n" tomaria o lugar
# do apelido, aqui ou dentro de `como_na_tela_sql`.
_COLUNA, _CELULA, _LINHA, _VEZES = '"a coluna"', '"a celula"', '"a linha"', '"as vezes"'
_NUMERO, _VAZIO, _CANCELA = '"o numero"', '"e vazio"', '"e da regra"'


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
    todas = bool(papeis & {"valor", "soma", "cancelamento"})  # os papéis com teste de valores
    dinheiro: set[str] = set()
    cancelam: set[str] = set()
    if todas:
        dinheiro, cancelam = _ler_amostra(con, tabela, nomes, s.cancelamento)
    passam = {"valor": dinheiro, "soma": dinheiro, "cancelamento": cancelam}
    # Sem título na regra, não há texto a comparar: depois do papel, a ordem é a da planilha.
    ordens = [ordenar("" if "semTitulo" in linha else linha["titulo"], s.planilha, primeiro=candidatas,
                      passam=passam.get(linha["papel"]))[:MAX_SUGESTOES]
              for linha, candidatas in s.linhas]

    sugeridas = list(dict.fromkeys(c for ordem in ordens for c in ordem))
    if not todas:  # os exemplos também precisam saber quais são dinheiro
        dinheiro, _ = _ler_amostra(con, tabela, sugeridas, "")
    exemplos = _exemplos(con, tabela, sugeridas, dinheiro)
    return [[{"coluna": c, "titulo": s.titulos[c], "exemplos": exemplos[c]}
             for c in ordem] for ordem in ordens]


def _celulas_sql(tabela: str, colunas: list[str], onde: str) -> str:
    """Uma linha por célula: a posição da coluna em `colunas`, o texto e a linha da planilha.

    Assim a expressão que lê o valor é uma só. Com uma por coluna, só planejar a consulta de uma
    base de 70 colunas leva mais de um segundo. O texto é porque a lista só aceita um tipo, e quem
    lê a célula já a converte.
    """
    textos = ", ".join(f'CAST("{c}" AS VARCHAR)' for c in colunas)
    return (f"SELECT unnest(range({len(colunas)})) AS {_COLUNA}, "
            f"unnest([{textos}]) AS {_CELULA}, "
            f'rowid AS {_LINHA} FROM "{tabela}" WHERE {onde}')


def _ler_amostra(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: list[str], cancelamento: str
) -> tuple[set[str], set[str]]:
    """Das `colunas`, as que parecem dinheiro e as que têm um dos valores de `cancelamento`.

    Numa base grande, um valor do indicador pode ficar fora da amostra: um raro, ou um que se repete
    no mesmo passo dela (uma linha a cada tantas), mesmo sendo comum. Isso só muda a ordem das
    sugestões, e com ela quais são as primeiras; nunca o que é lembrado ou comparado.
    """
    if not colunas:
        return set(), set()
    cancela, params = indicador_sql(_CELULA, cancelamento)
    celulas = _celulas_sql(tabela, colunas, colunas_valor.na_amostra_sql(con, tabela))
    # Só nos distintos: ler o valor de cada célula, uma a uma, demora quase o dobro.
    distintas = f"SELECT {_COLUNA}, {_CELULA}, count(*) AS {_VEZES} FROM ({celulas}) GROUP BY 1, 2"
    lidas = (f"SELECT {_COLUNA}, {_VEZES}, {vazio_sql(_CELULA)} AS {_VAZIO}, "
             f"{valor_sql(_CELULA)} AS {_NUMERO}, {cancela} AS {_CANCELA} FROM ({distintas})")
    dinheiro, cancelam = set(), set()
    for i, preenchidas, numeros, centavos, tem in con.execute(
            f"SELECT {_COLUNA}, COALESCE(sum({_VEZES}) FILTER (NOT {_VAZIO}), 0), "
            f"COALESCE(sum({_VEZES}) FILTER ({_NUMERO} IS NOT NULL), 0), "
            f"{colunas_valor.tem_centavos_sql(_NUMERO)}, bool_or({_CANCELA}) "
            f"FROM ({lidas}) GROUP BY 1", params).fetchall():
        if colunas_valor.parece_dinheiro(preenchidas, numeros, centavos):
            dinheiro.add(colunas[i])
        if tem:
            cancelam.add(colunas[i])
    return dinheiro, cancelam


def _exemplos(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: list[str], dinheiro: set[str]
) -> dict[str, list[str]]:
    """Os primeiros valores distintos e não vazios de cada coluna, como a tela os escreve."""
    valores = [c for c in colunas if c in dinheiro]
    exemplos = _primeiros(con, tabela, [c for c in colunas if c not in dinheiro])
    exemplos |= _primeiros(con, tabela, valores, valor=True)
    # Saber se "1.234" é 1234 pede a coluna inteira: só se lê quando os exemplos dependem disso.
    com_milhar = _primeiros(con, tabela, valores, valor=True, ponto_milhar=True)
    for c in valores:
        if com_milhar[c] != exemplos[c] and usa_ponto_milhar(con, tabela, c):
            exemplos[c] = com_milhar[c]
    return exemplos


def _primeiros(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: list[str], *,
    valor: bool = False, ponto_milhar: bool = False,
) -> dict[str, list[str]]:
    """`_exemplos` de colunas que se escrevem do mesmo jeito."""
    primeiros: dict[str, list[str]] = {c: [] for c in colunas}
    if not colunas:
        return primeiros
    texto = como_na_tela_sql(_CELULA, valor=valor, ponto_milhar=ponto_milhar)
    celulas = _celulas_sql(tabela, colunas, f"rowid < {_LINHAS_DE_EXEMPLO}")
    for i, exemplo in con.execute(
            f"SELECT {_COLUNA}, {texto} FROM ({celulas}) WHERE NOT {vazio_sql(_CELULA)} "
            "GROUP BY 1, 2 QUALIFY row_number() OVER "
            f"(PARTITION BY {_COLUNA} ORDER BY min({_LINHA})) <= {_EXEMPLOS} "
            f"ORDER BY {_COLUNA}, min({_LINHA})").fetchall():
        primeiros[colunas[i]].append(exemplo)
    return primeiros
