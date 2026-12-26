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
AMOSTRA = 3_000  # linhas, no máximo
MIN_DA_AMOSTRA = 0.95  # das linhas preenchidas, as que contêm o valor ou juntam outras colunas
MIN_DE_VALORES = 3  # diferentes, para um valor achado só em parte das linhas não ser acaso
MIN_DE_LINHAS = 10  # com um valor incomum achado, para descartar a coluna
MIN_DA_CONTIDA = 0.5  # valores diferentes da coluna contida, em relação aos da que a contém

_SEPARADOR = r"[^\p{L}\p{N}]"
_CURTO = r"regexp_replace(printf('%.2f', round(numero, 2)), '\.?0+$', '')"  # 1234.50 → 1234.5
# Como a planilha escreveria um valor, sem o sinal: o texto dela; com duas casas; sem os zeros do
# fim; com os 15 dígitos que o Excel mostra; e com milhar.
_ESCRITAS = (
    r"[regexp_replace(upper(trim(v)), '^[-(]|[-)]$', '', 'g'), printf('%.2f', round(numero, 2)), "
    "valor, printf('%.15g', numero), format('{:,.2f}', round(numero, 2))]")


@dataclass(frozen=True)
class Lado:
    """Uma base. `monetarias` é um subconjunto de `dinheiro`."""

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

    Um valor com centavos é achado mesmo colado no que vem antes ("100045,10"). Um inteiro colado,
    não: "1000450" pode ser só um número.
    """
    if not lado.colunas:
        return Descartadas(frozenset(), frozenset())
    with _temporarias(con, "_cz_cruas", "_cz_celulas", "_cz_colunas", "_cz_textos", "_cz_partes",
                      "_cz_valores"):
        _amostrar(con, lado)
        achadas = _com_valor(con)
        com_valor = [i for i, certa in achadas.items() if certa]
        juntam = _que_juntam(con)
        if fracas := achadas.keys() - set(com_valor):
            juntam |= fracas & _que_contem_outra(con)
    return Descartadas(com_valor=frozenset(lado.colunas[i] for i in com_valor),
                       juntam=frozenset(lado.colunas[i] for i in juntam))


def _com_valor(con: duckdb.DuckDBPyConnection) -> dict[int, bool]:
    """As que contêm o valor de alguma coluna de dinheiro, nas linhas em que ela tem valor.

    O valor mais comum e o zero estão numa nota por acaso ("123-1" e a quantidade 1): a coluna
    precisa conter também os outros. E, se só contém os outros (débito e crédito em colunas
    separadas, imposto quase sempre zero), eles precisam ser variados.

    Devolve {coluna: certa}. Sem isso, ou com os outros em menos de `MIN_DE_LINHAS` linhas, a prova
    é fraca: sozinha, não descarta a coluna.
    """
    linhas = con.execute(
        "WITH achados AS (SELECT DISTINCT x.col, x.rid, v.col AS parte, v.valor, v.comum, v.colado "
        "FROM temp._cz_textos x JOIN temp._cz_valores v "
        "ON v.rid = x.rid AND contains(x.texto, v.forma)), "
        "achou AS (SELECT col, parte, colado, count(*) AS todas, "
        "count(*) FILTER (NOT comum) AS raras, "
        "count(DISTINCT valor) FILTER (NOT comum) AS variadas FROM achados GROUP BY ALL), "
        "total AS (SELECT x.col, v.col AS parte, v.colado, count(*) AS todas, "
        "count(*) FILTER (NOT v.comum) AS raras FROM temp._cz_textos x JOIN "
        "(SELECT DISTINCT rid, col, comum, colado FROM temp._cz_valores) v ON v.rid = x.rid "
        "GROUP BY ALL) "
        f"SELECT a.col, bool_or(a.raras >= {MIN_DE_LINHAS} "
        f"AND (a.variadas >= {MIN_DE_VALORES} OR a.todas >= {MIN_DA_AMOSTRA} * t.todas)) "
        "FROM achou a JOIN total t USING (col, parte, colado) "
        f"WHERE a.raras > 0 AND a.raras >= {MIN_DA_AMOSTRA} * t.raras GROUP BY a.col").fetchall()
    return {int(i): bool(certa) for i, certa in linhas}


_PARTES = (
    "temp._cz_textos x JOIN temp._cz_partes p ON p.rid = x.rid AND p.col <> x.col "
    "AND contains(x.sem_zeros, p.forma) AND x.sem_zeros <> p.forma "
    "JOIN temp._cz_colunas c ON c.col = p.col WHERE x.separada")


def _que_juntam(con: duckdb.DuckDBPyConnection) -> set[int]:
    """As que têm, na mesma linha, valores diferentes de duas ou mais colunas."""
    linhas = con.execute(
        f"WITH juntas AS (SELECT x.col, x.rid FROM {_PARTES} "
        "GROUP BY ALL HAVING min(p.valor) <> max(p.valor) AND bool_or(c.varia)) "
        "SELECT j.col FROM juntas j JOIN temp._cz_colunas c ON c.col = j.col "
        f"GROUP BY j.col HAVING count(*) >= {MIN_DA_AMOSTRA} * any_value(c.preenchidas)"
    ).fetchall()
    return {int(i) for i, in linhas}


def _que_contem_outra(con: duckdb.DuckDBPyConnection) -> set[int]:
    """As que têm sempre o valor de uma outra coluna, que varia e não é de dinheiro.

    Com a prova fraca de `_com_valor`, é a chave "1000_", de um imposto quase sempre vazio.
    A série, de poucos valores, não conta: "1000-1" é uma nota.
    """
    linhas = con.execute(
        f"WITH contidas AS (SELECT x.col, count(DISTINCT x.rid) AS n FROM {_PARTES} "
        "AND c.varia AND NOT c.dinheiro GROUP BY x.col, p.col "
        f"HAVING count(DISTINCT p.valor) >= {MIN_DA_CONTIDA} * count(DISTINCT x.texto)) "
        "SELECT DISTINCT j.col FROM contidas j JOIN temp._cz_colunas c ON c.col = j.col "
        f"WHERE j.n >= {MIN_DA_AMOSTRA} * c.preenchidas").fetchall()
    return {int(i) for i, in linhas}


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
        "CREATE OR REPLACE TEMP TABLE _cz_colunas AS SELECT col, count(*) AS preenchidas, "
        "min(valor) <> max(valor) AS varia, mode(valor) AS comum, "
        "any_value(dinheiro) AS dinheiro, "
        f"count(*) FILTER (regexp_matches(texto, '{_SEPARADOR}')) >= {MIN_DA_AMOSTRA} * count(*) "
        "AS separada FROM temp._cz_celulas GROUP BY col")
    # Sem separador não há partes, mas o texto ainda pode ser o próprio valor.
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_textos AS SELECT *, "
        f"{_sem_zeros_sql('texto')} AS sem_zeros FROM (SELECT rid, col, c.separada, "
        f"{_delimitado_sql('texto')} AS texto FROM temp._cz_celulas JOIN temp._cz_colunas c "
        "USING (col) WHERE NOT c.dinheiro AND c.varia)")
    # Só um traço, que é célula vazia, não é parte.
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_partes AS SELECT rid, col, valor, "
        f"{_sem_zeros_sql(_delimitado_sql('forma'))} AS forma FROM ("
        "SELECT rid, col, valor, unnest(list_distinct(CASE WHEN numero IS NULL "
        f"THEN [texto, upper(trim(v))] ELSE {_ESCRITAS} END)) AS forma FROM temp._cz_celulas) "
        rf"WHERE regexp_matches(forma, '[\p{{L}}\p{{N}}]')")
    # Cada escrita, também com ponto e vírgula trocados. A com decimais entra de novo sem a marca
    # do começo (`colado`): serve para achar o valor colado no que vem antes.
    con.execute(
        "CREATE OR REPLACE TEMP TABLE _cz_valores AS "
        "SELECT rid, col, valor, comum, colado, CASE WHEN colado THEN forma[2:] ELSE forma END "
        "AS forma FROM (SELECT rid, col, valor, comum, "
        r"unnest(CASE WHEN centavos AND regexp_matches(forma, '^\d.*[.,]') "
        f"THEN [false, true] ELSE [false] END) AS colado, {_delimitado_sql('forma')} AS forma "
        "FROM (SELECT rid, col, valor, valor = '0' OR valor = comum AS comum, "
        "round(numero, 2) <> trunc(numero) AS centavos, unnest(list_distinct(list_concat("
        f"{_ESCRITAS}, [translate(e, '.,', ',.') FOR e IN {_ESCRITAS}]))) AS forma "
        "FROM temp._cz_celulas JOIN temp._cz_colunas USING (col) WHERE numero IS NOT NULL))")


def _delimitado_sql(texto: str) -> str:
    """Com uma marca nas pontas e em volta de cada separador.

    Assim `contains` só acha um pedaço que começa e termina na ponta do texto ou num separador,
    mesmo que ele tenha separadores dentro, como "1.234,56".
    """
    marcado = rf"regexp_replace({texto}, '({_SEPARADOR})', chr(1) || '\1' || chr(1), 'g')"
    return f"(chr(1) || {marcado} || chr(1))"


def _sem_zeros_sql(delimitado: str) -> str:
    """Tira os zeros à esquerda dos pedaços só de dígitos, como a chave faz com a nota inteira."""
    return (rf"regexp_replace({delimitado}, chr(1) || '0+(\d+)' || chr(1), "
            r"chr(1) || '\1' || chr(1), 'g')")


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
