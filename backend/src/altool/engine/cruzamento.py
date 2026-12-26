"""O que os dados de duas bases dizem sobre como conciliá-las. Só lê; quem decide é a pessoa.

As contagens são exatas e usam a chave do motor (`sql_chaves`). A amostra só descarta colunas.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from math import log

import duckdb

from .sql_chaves import parte_sql
from .sql_valores import valor_sql

MIN_EM_COMUM = 100
MIN_DO_MENOR = 0.5  # parte dos valores do lado menor que existe no outro
AMOSTRA = 5_000  # linhas, no máximo
MIN_DA_AMOSTRA = 0.95  # das linhas preenchidas, as que contêm o valor ou juntam outras colunas
# Um valor que se repete mais que isso (quantidade 1, imposto 0) aparece numa nota por acaso.
MAX_REPETIDO = 0.9

_SEPARADOR = r"[^\p{L}\p{N}]"
_DUAS_CASAS = "printf('%.2f', round(numero, 2))"
_CURTO = rf"regexp_replace({_DUAS_CASAS}, '\.?0+$', '')"  # 1234.50 → 1234.5


@dataclass(frozen=True)
class Lado:
    tabela: str
    colunas: tuple[str, ...]  # da planilha, na ordem dela; sem as do app
    dinheiro: frozenset[str]  # marcadas na base, ou que parecem dinheiro
    monetarias: frozenset[str]  # só as marcadas: comparam por valor na chave
    milhar: frozenset[str]  # "1.234" é 1234


Par = tuple[str, str]  # (coluna de A, coluna de B)


@dataclass(frozen=True)
class Ligacao:
    par: Par
    em_comum: int  # valores distintos, como os outros dois
    de_a: int
    de_b: int


@dataclass(frozen=True)
class Descartadas:
    com_valor: frozenset[str]  # contêm o valor da linha: nunca servem
    juntam: frozenset[str]  # juntam outras colunas: só servem se nada mais servir


def ligacoes(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, *,
    fora_a: Descartadas | None = None, fora_b: Descartadas | None = None,
) -> list[Ligacao]:
    """Os pares de colunas que ligam as bases, o melhor antes; vazia se nenhum serve.

    `fora_a` e `fora_b` são as `descartadas` de cada lado, para quem já as tem.
    """
    fora_a, fora_b = fora_a or descartadas(con, a), fora_b or descartadas(con, b)
    de_a: dict[int, int] = {}
    comuns: list[tuple[int, int, int, int]] = []
    with _temporarias(con, "_cz_a", "_cz_d"):
        con.execute("CREATE OR REPLACE TEMP TABLE _cz_a(col INTEGER, valor VARCHAR)")
        for i, n in _distintos(con, a, fora_a):
            de_a[i] = n
            con.execute(f"INSERT INTO temp._cz_a SELECT {i}, valor FROM temp._cz_d")
        # Uma coluna de B por vez: os valores de todas juntas não cabem na memória.
        for j, n in _distintos(con, b, fora_b) if de_a else ():
            comuns += [(i, j, em_comum, n) for i, em_comum in con.execute(
                "SELECT a.col, count(*) FROM temp._cz_a a JOIN temp._cz_d b USING (valor) "
                "GROUP BY a.col").fetchall()]
    achadas = []
    for i, j, n, de_b in comuns:
        menor = min(de_a[i], de_b)
        if n >= MIN_EM_COMUM and n >= MIN_DO_MENOR * menor:
            # Cinco códigos coincidem por acaso: pesa mais quem tem mais valores em comum.
            achadas.append((-n / menor * log(n + 1), i, j,
                            Ligacao((a.colunas[i], b.colunas[j]), n, de_a[i], de_b)))
    ordenadas = [x[-1] for x in sorted(achadas, key=lambda x: x[:3])]
    return [x for x in ordenadas
            if x.par[0] not in fora_a.juntam and x.par[1] not in fora_b.juntam] or ordenadas


def _distintos(
    con: duckdb.DuckDBPyConnection, lado: Lado, fora: Descartadas
) -> Iterator[tuple[int, int]]:
    """(posição, quantos valores) de cada coluna que pode ligar, com os valores em `_cz_d`.

    Vazio não é valor. A coluna com menos de `MIN_EM_COMUM` não liga nada e fica de fora.
    """
    for i, coluna in enumerate(lado.colunas):
        if coluna in lado.dinheiro or coluna in fora.com_valor:
            continue
        # Normaliza só depois de tirar as repetidas: é a parte cara.
        con.execute(
            "CREATE OR REPLACE TEMP TABLE _cz_d AS "
            f"SELECT DISTINCT {parte_sql('v')} AS valor FROM "
            f'(SELECT DISTINCT "{coluna}" AS v FROM "{lado.tabela}")')
        n = _um(con, "SELECT count(valor) FROM temp._cz_d")
        if n >= MIN_EM_COMUM:
            yield i, n


def descartadas(con: duckdb.DuckDBPyConnection, lado: Lado) -> Descartadas:
    """As colunas que não são uma informação só, vistas numa amostra das linhas.

    `período_nota_valor` contém o valor da linha. `período_nota` junta outras: contém, como partes,
    valores diferentes de duas ou mais colunas, e ao menos uma delas não é constante.
    """
    if not lado.colunas:
        return Descartadas(frozenset(), frozenset())
    with _temporarias(con, "_cz_cruas", "_cz_celulas", "_cz_textos", "_cz_partes", "_cz_colunas"):
        _amostrar(con, lado)
        minimo = f">= {MIN_DA_AMOSTRA} * any_value(c.preenchidas)"
        achadas = (
            "SELECT x.rid, x.col, p.col AS parte, p.valor, x.texto = p.forma AS inteira "
            "FROM temp._cz_textos x JOIN temp._cz_partes p "
            "ON p.rid = x.rid AND p.col <> x.col AND contains(x.texto, p.forma)")
        linhas = con.execute(
            f"WITH achadas AS MATERIALIZED ({achadas}), "
            "com_valor AS (SELECT x.col FROM achadas x "
            "JOIN temp._cz_colunas p ON p.col = x.parte AND p.prova_valor "
            "JOIN temp._cz_colunas c ON c.col = x.col "
            f"GROUP BY x.col, x.parte HAVING count(DISTINCT x.rid) {minimo}), "
            "juntas AS (SELECT x.col, x.rid FROM achadas x "
            "JOIN temp._cz_colunas p ON p.col = x.parte WHERE NOT x.inteira "
            "GROUP BY ALL HAVING min(x.valor) <> max(x.valor) AND bool_or(p.varia)), "
            "juntam AS (SELECT x.col FROM juntas x JOIN temp._cz_colunas c ON c.col = x.col "
            f"GROUP BY x.col HAVING count(*) {minimo}) "
            "SELECT DISTINCT col, true FROM com_valor UNION ALL SELECT col, false FROM juntam"
        ).fetchall()
    return Descartadas(
        com_valor=frozenset(lado.colunas[i] for i, valor in linhas if valor),
        juntam=frozenset(lado.colunas[i] for i, valor in linhas if not valor))


def _amostrar(con: duckdb.DuckDBPyConnection, lado: Lado) -> None:
    """A amostra, uma célula por linha: os textos em que procurar e as partes a procurar neles."""
    total = _um(con, f'SELECT count(*) FROM "{lado.tabela}"')
    passo = max(1, -(-total // AMOSTRA))
    posicoes = list(range(len(lado.colunas)))
    dinheiro = [i for i in posicoes if lado.colunas[i] in lado.dinheiro]
    milhar = [i for i in dinheiro if lado.colunas[i] in lado.milhar]
    textos = ", ".join(f'CAST("{c}" AS VARCHAR)' for c in lado.colunas)
    # Em dois passos: as poucas linhas da amostra usariam um núcleo só, e as células usam todos.
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_cruas AS SELECT * FROM ("
        f"SELECT rowid AS rid, unnest({posicoes}) AS col, unnest([{textos}]) AS v "
        f'FROM "{lado.tabela}" WHERE rowid % {passo} = 0) WHERE v IS NOT NULL')
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_celulas AS SELECT *, "
        f"CASE WHEN numero IS NULL THEN texto ELSE {_CURTO} END AS valor FROM (SELECT *, "
        f"{parte_sql('v')} AS texto, abs(CASE WHEN list_contains({milhar}::INT[], col) "
        f"THEN {valor_sql('v', ponto_milhar=True)} "
        f"WHEN list_contains({dinheiro}::INT[], col) THEN {valor_sql('v')} END) AS numero, "
        f"list_contains({dinheiro}::INT[], col) AS dinheiro FROM temp._cz_cruas)")
    # Num WHERE acima, o DuckDB repetiria a normalização inteira em cada parte da condição.
    con.execute("DELETE FROM temp._cz_celulas WHERE texto IS NULL")
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_colunas AS SELECT col, sum(n)::BIGINT AS preenchidas, "
        "count(*) > 1 AS varia, "
        f"bool_and(dinheiro) AND max(n) <= {MAX_REPETIDO} * sum(n) AS prova_valor "
        "FROM (SELECT col, valor, any_value(dinheiro) AS dinheiro, count(*) AS n "
        "FROM temp._cz_celulas GROUP BY col, valor) GROUP BY col")
    # Sem separador não há parte: poupa quase todas as colunas.
    con.execute(
        f"CREATE OR REPLACE TEMP TABLE _cz_textos AS SELECT rid, col, {_delimitado_sql('texto')} "
        "AS texto FROM temp._cz_celulas WHERE col IN (SELECT col FROM temp._cz_celulas "
        "WHERE NOT dinheiro GROUP BY col HAVING count(*) FILTER "
        rf"(regexp_matches(texto, '{_SEPARADOR}')) >= {MIN_DA_AMOSTRA} * count(*))")
    # Como a planilha escreveria: o texto dela e, em dinheiro, o número sem sinal, com ou sem os
    # zeros do fim e com ponto ou vírgula. Só um traço, que é célula vazia, não é parte.
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_partes AS "
        f"SELECT rid, col, valor, {_delimitado_sql('forma')} AS forma FROM ("
        "SELECT rid, col, valor, unnest(list_distinct(CASE WHEN numero IS NULL "
        "THEN [texto, upper(trim(v))] "
        rf"ELSE [regexp_replace(upper(trim(v)), '^[-(]|[-)]$', '', 'g'), {_DUAS_CASAS}, "
        f"replace({_DUAS_CASAS}, '.', ','), valor, replace(valor, '.', ',')] END)) AS forma "
        rf"FROM temp._cz_celulas) WHERE regexp_matches(forma, '[\p{{L}}\p{{N}}]')")


def _delimitado_sql(texto: str) -> str:
    """Com uma marca nas pontas e em volta de cada separador.

    Assim `contains` só acha um pedaço que começa e termina na ponta do texto ou num separador,
    mesmo que ele tenha separadores dentro, como "1.234,56".
    """
    marcado = rf"regexp_replace({texto}, '({_SEPARADOR})', chr(1) || '\1' || chr(1), 'g')"
    return f"(chr(1) || {marcado} || chr(1))"


@contextmanager
def _temporarias(con: duckdb.DuckDBPyConnection, *tabelas: str) -> Iterator[None]:
    """Apaga as `tabelas` ao sair, também se a busca parar no meio."""
    def apagar() -> None:
        for t in tabelas:
            con.execute(f"DROP TABLE IF EXISTS temp.{t}")

    try:
        yield
        apagar()
    except BaseException:
        # Numa transação abortada nada mais roda, e o fim dela já apaga as tabelas.
        with suppress(duckdb.Error):
            apagar()
        raise


def _um(con: duckdb.DuckDBPyConnection, sql: str) -> int:
    return int(con.execute(sql).fetchone()[0])  # type: ignore[index]
