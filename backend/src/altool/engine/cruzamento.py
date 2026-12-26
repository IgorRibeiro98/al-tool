"""O que os dados de duas bases dizem sobre como conciliá-las. Só lê; quem decide é a pessoa.

As contagens são exatas e usam a chave do motor (`sql_chaves`). A amostra só descarta colunas.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from math import log

import duckdb

from ..domain.nomes_de_coluna import dobrar, nome_de_sem_titulo
from ..domain.periodo import normalizar_periodo
from .notas_da_chave import Lado, Par, ao_menos, da_chave, ligar, mantidas, temporarias, um
from .sql_chaves import parte_sql
from .sql_valores import valor_sql
from .valores_da_regra import (
    MAX_OPCOES,
    Numeros,
    OpcaoDeValor,
    Valores,
    abertos,
    notas_que_batem,
    que_batem,
    valores,
)

MIN_EM_COMUM = 100
MIN_DO_MENOR = 0.5  # parte dos valores do lado menor que existe no outro
MAX_PRINCIPAIS = 5  # ligações em que se conta o valor, para escolher a principal
# Uma ligação se prova se batem ao menos tantas notas, e esta parte das que têm valor nos dois
# lados. A primeira que se prova fica. Se não, outra que se prove só ganha dela por mais do que
# tantas vezes: nas notas que batem, com as mesmas colunas de valor, e na maior parte que bate.
MIN_BATIDAS = 10
MIN_DA_PROVA = 0.5
VEZES_A_PRIMEIRA = 2
AMOSTRA = 3_000  # linhas, no máximo
MIN_DA_AMOSTRA = 0.95  # das linhas preenchidas, as que contêm o valor ou juntam outras colunas
MIN_DE_VALORES = 3  # diferentes, para um valor achado só em parte das linhas não ser acaso
MIN_DE_LINHAS = 10  # com um valor incomum achado, para descartar a coluna
MIN_DA_CONTIDA = 0.5  # valores diferentes da coluna contida, em relação aos da que a contém

MAX_PROTECOES = 3
MAX_VALORES = 200  # diferentes, numa coluna que protege a chave
MIN_MANTIDO = 0.99  # das notas em comum e das linhas com par, com a proteção
MAX_PERDA = 0.001  # das notas que batem
NOTAS_NA_AMOSTRA = 2_000  # mais ou menos
MIN_MANTIDO_NA_AMOSTRA = 0.95  # abaixo de `MIN_MANTIDO`: a amostra só descarta o que passa longe
MIN_DE_DATAS = 0.95  # dos valores diferentes, para a coluna ser de datas
MIN_DE_DATAS_CURTAS = 10  # diferentes, como "05.01.30": com menos, são códigos
ANOS = range(1990, 2101)  # de uma data; "10.01.0100" é um código
MIN_FORA_DO_COMUM = 0.5  # das notas com um valor que não é o mais comum, as que concordam

_8_DIGITOS = re.compile(r"[0-9]{8}")
_3_PARES = re.compile(r"[0-9]{1,2}([.-])[0-9]{1,2}\1[0-9]{2}")  # "05.01.30"
_HORA = r"(?:[ T][0-9]{1,2}:[0-9]{2}.*)?"
# Mais escritas do que a chave reconhece: aqui só se decide se a coluna é de datas.
_DATAS = [re.compile(x + _HORA) for x in (
    r"(?P<ano>[0-9]{4})[-/](?P<mes>[0-9]{1,2})[-/](?P<dia>[0-9]{1,2})",
    r"(?P<ano>[0-9]{4})(?P<mes>[0-9]{2})(?P<dia>[0-9]{2})",
    r"(?P<dia>[0-9]{1,2})[-/.](?P<mes>[0-9]{1,2})[-/.](?P<ano>[0-9]{4})",
    r"(?P<dia>[0-9]{1,2})([-/.])(?P<mes>[0-9]{1,2})\2(?P<ano>[0-9]{2})")]
_SEPARADOR = r"[^\p{L}\p{N}]"
_CURTO = r"regexp_replace(printf('%.2f', round(numero, 2)), '\.?0+$', '')"  # 1234.50 → 1234.5
# Como a planilha escreveria um valor, sem o sinal: o texto dela; com duas casas; sem os zeros do
# fim; com os 15 dígitos que o Excel mostra; e com milhar.
_ESCRITAS = (
    r"[regexp_replace(upper(trim(v)), '^[-(]|[-)]$', '', 'g'), printf('%.2f', round(numero, 2)), "
    "valor, printf('%.15g', numero), format('{:,.2f}', round(numero, 2))]")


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
    with temporarias(con, "_cz_a", "_cz_d"):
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


def escolher_principal(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, achadas: Sequence[Ligacao], lidos: Numeros,
    pedida: Par | None = None,
) -> tuple[Par, Valores]:
    """Das `ligacoes`, a coluna principal da chave, e os `valores` só com ela.

    É a primeira, a não ser que ela não se prove e com outra batam bem mais notas: o número da
    linha, de 1 em diante nos dois lados, liga mais do que a nota, mas junta linhas que não têm
    relação. Poucas batidas são acaso, e não trocam nada.
    """
    def contar_valores(x: Ligacao, coluna: Par | None = pedida) -> tuple[Par, Valores]:
        return x.par, valores(con, a, b, [x.par], coluna, lidos=lidos)

    def na_primeira(prova: OpcaoDeValor) -> int:
        """Com a primeira ligação, as notas que batem nas mesmas colunas de valor."""
        opcoes = primeira[1].opcoes
        coluna = prova.a, prova.b
        if len(opcoes) >= MAX_OPCOES and coluna not in [(x.a, x.b) for x in opcoes]:
            opcoes = contar_valores(achadas[0], coluna)[1].opcoes  # ela pode ter ficado de fora
        return next((que_batem(x) for x in opcoes if (x.a, x.b) == coluna), 0)

    primeira = melhor = contar_valores(achadas[0])
    if _prova(primeira[1]):
        return primeira
    parte = max((_parte(x) for x in primeira[1].opcoes if que_batem(x) >= MIN_BATIDAS), default=0.0)
    na_melhor = 0
    for x in achadas[1:MAX_PRINCIPAIS]:
        outra = contar_valores(x)
        prova = _prova(outra[1])
        if (prova and que_batem(prova) > na_melhor and _parte(prova) > VEZES_A_PRIMEIRA * parte
                and que_batem(prova) > VEZES_A_PRIMEIRA * na_primeira(prova)):
            melhor, na_melhor = outra, que_batem(prova)
    return melhor


def _parte(opcao: OpcaoDeValor) -> float:
    """Das notas com valor nos dois lados, a parte que bate."""
    return que_batem(opcao) / opcao.com_valor


def _prova(achados: Valores) -> OpcaoDeValor | None:
    """A opção que mais bate entre as que não são acaso. Um acaso que bate mais não importa."""
    return max((x for x in achados.opcoes if que_batem(x) >= MIN_BATIDAS
                and ao_menos(que_batem(x), MIN_DA_PROVA, x.com_valor)),
               key=que_batem, default=None)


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
        n = um(con, "SELECT count(valor) FROM temp._cz_d")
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
    with temporarias(con, "_cz_cruas", "_cz_celulas", "_cz_colunas", "_cz_textos", "_cz_partes",
                      "_cz_valores"):
        _amostrar(con, lado)
        achadas = _com_valor(con)
        com_valor = [i for i, certa in achadas.items() if certa]
        juntam = _que_juntam(con)
        if fracas := achadas.keys() - set(com_valor):
            juntam |= fracas & _que_contem_outra(con)
    return Descartadas(com_valor=frozenset(lado.colunas[i] for i in com_valor),
                       juntam=frozenset(lado.colunas[i] for i in juntam))


def tem_o_valor(
    con: duckdb.DuckDBPyConnection, lado: Lado, colunas: Sequence[str], valor: str | None = None
) -> bool:
    """Se uma das `colunas` é de dinheiro ou contém o valor da linha: numa chave com ela, o valor
    bate sempre. `valor` é a coluna que a pessoa escolheu, que pode não parecer dinheiro."""
    dinheiro = lado.dinheiro | ({valor} if valor else set())
    if dinheiro.intersection(colunas):
        return True
    # Só as que importam: a base pode ter mais de cem.
    vistas = tuple(c for c in lado.colunas if c in colunas or c in dinheiro)
    return bool(descartadas(con, replace(lado, colunas=vistas, dinheiro=dinheiro)).com_valor)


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
    total = um(con, f'SELECT count(*) FROM "{lado.tabela}"')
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


def protecoes(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, principal: Par, *,
    fora_a: Descartadas | None = None, fora_b: Descartadas | None = None,
    lidos: Numeros | None = None, da_principal: Valores | None = None,
) -> list[Par]:
    """Os pares de poucos valores que entram na chave com a `principal`, por concordarem.

    Cada um é testado com os já escolhidos. O de período vem primeiro, e por isso sempre cabe.

    Já prontos, se quem chama os tem: as `descartadas`, os `numeros` e, em `da_principal`, os
    `valores` da chave só com a principal.
    """
    fora_a, fora_b = fora_a or descartadas(con, a), fora_b or descartadas(con, b)
    de_a = _de_poucos_valores(con, a, fora_a, principal[0])
    de_b = _de_poucos_valores(con, b, fora_b, principal[1]) if de_a else {}
    if not de_b:
        return []
    escolhidas: list[Par] = []
    with (abertos(con, a, b, None, lidos) as n,
          temporarias(con, *da_chave("so"), *da_chave("com"))):
        so = ligar(con, a, b, [principal], "so")
        candidatas = _que_concordam(con, a, b, de_a, de_b) if so.em_comum else []
        if not candidatas:
            return []
        v = da_principal or valores(con, a, b, [principal], lidos=n)
        clara = v.opcoes[0] if v.clara else None

        def serve(conjunto: list[Par]) -> bool:
            com = ligar(con, a, b, [principal, *conjunto], "com")
            if not (ao_menos(mantidas(con), MIN_MANTIDO, so.em_comum)
                    and ao_menos(com.linhas_a, MIN_MANTIDO, so.linhas_a)
                    and ao_menos(com.linhas_b, MIN_MANTIDO, so.linhas_b)):
                return False
            return clara is None or ao_menos(
                notas_que_batem(con, n, clara), 1 - MAX_PERDA, que_batem(clara))

        recusados: list[list[Par]] = []
        for so_periodo in (True, False):
            for par, periodo in candidatas:
                if len(escolhidas) == (1 if so_periodo else MAX_PROTECOES):
                    break
                conjunto = [*escolhidas, par]
                if (any(par[0] == x or par[1] == y for x, y in escolhidas)
                        or (so_periodo and not periodo) or conjunto in recusados):
                    continue
                if serve(conjunto):
                    escolhidas.append(par)
                else:
                    recusados.append(conjunto)
    return escolhidas


def _de_poucos_valores(
    con: duckdb.DuckDBPyConnection, lado: Lado, fora: Descartadas, principal: str
) -> dict[str, frozenset[str]]:
    """As colunas que podem proteger a chave, com os valores de cada uma."""
    colunas = [c for c in lado.colunas if c != principal and c not in lado.dinheiro
               and c not in fora.com_valor and c not in fora.juntam]
    if not colunas:
        return {}
    passo = max(1, -(-um(con, f'SELECT count(*) FROM "{lado.tabela}"') // AMOSTRA))
    muitos = {int(i) for i, in con.execute(
        f"SELECT col FROM (SELECT DISTINCT col, {parte_sql('v')} AS valor FROM ("
        f"{_celulas_sql(colunas)} FROM \"{lado.tabela}\" WHERE rowid % {passo} = 0)) "
        f"GROUP BY col HAVING count(valor) > {MAX_VALORES}").fetchall()}
    achadas = {}
    for i, c in enumerate(colunas):
        if i in muitos:
            continue
        linhas = con.execute(
            f"SELECT DISTINCT {parte_sql('v')} AS valor FROM "
            f'(SELECT DISTINCT "{c}" AS v FROM "{lado.tabela}") LIMIT {MAX_VALORES + 2}').fetchall()
        vistos = frozenset(str(x) for x, in linhas if x is not None)
        if 1 <= len(vistos) <= MAX_VALORES and not _e_data(lado.titulo(c), vistos):
            achadas[c] = vistos
    return achadas


def _celulas_sql(colunas: Sequence[str]) -> str:
    """SELECT de uma linha por célula: `col`, a posição em `colunas`, e `v`."""
    textos = ", ".join(f'CAST("{c}" AS VARCHAR)' for c in colunas)
    return f"SELECT unnest({list(range(len(colunas)))}) AS col, unnest([{textos}]) AS v"


def _que_concordam(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado,
    de_a: Mapping[str, frozenset[str]], de_b: Mapping[str, frozenset[str]],
) -> list[tuple[Par, bool]]:
    """(par, é de período) dos que concordam numa amostra das notas em comum, o melhor antes.

    Duas colunas quase sempre "0" concordam sem ter relação. Por isso, se os títulos são outros, o
    par precisa concordar também nas notas em que o valor não é o mais comum. O de período não.
    """
    cols_a, cols_b = list(de_a), list(de_b)
    with temporarias(con, "_cz_ca", "_cz_cb"):
        passo = max(1, um(con, "SELECT count(*) FROM temp._cz_so_g") // NOTAS_NA_AMOSTRA)
        for lado, x, colunas in ((a, "a", cols_a), (b, "b", cols_b)):
            con.execute(
                f"CREATE OR REPLACE TEMP TABLE _cz_c{x} AS SELECT g, col, "
                f"{parte_sql('v')} AS valor, sum(n) AS linhas "
                "FROM (SELECT g, col, v, count(*) AS n FROM ("
                f'{_celulas_sql(colunas)}, g FROM "{lado.tabela}" t JOIN temp._cz_so_{x} s '
                "ON s.rid = t.rowid JOIN temp._cz_so_g USING (g) "
                f"WHERE hash(_cz_so_g.chave) % {passo} = 0) GROUP BY ALL) GROUP BY ALL")
        totais = [um(con, f"SELECT coalesce(sum(linhas), 0) FROM temp._cz_c{x} WHERE col = 0")
                  for x in "ab"]
        amostra = um(con, "SELECT count(DISTINCT g) FROM temp._cz_ca")
        linhas = con.execute(
            "WITH comuns AS (SELECT col, mode(valor) AS comum FROM temp._cz_ca GROUP BY col), "
            "x AS (SELECT c.*, valor <> comum AS raro FROM temp._cz_ca c JOIN comuns USING (col)), "
            "raros AS (SELECT col, count(DISTINCT g) AS total FROM x WHERE raro GROUP BY col), "
            "pares AS (SELECT x.col AS i, y.col AS j, count(DISTINCT g) AS notas, "
            "count(DISTINCT g) FILTER (raro) AS raras, sum(x.linhas) AS la, sum(y.linhas) AS lb "
            "FROM x JOIN temp._cz_cb y USING (g, valor) GROUP BY ALL) "
            "SELECT i, j, notas, raras, coalesce(total, 0), la, lb "
            "FROM pares LEFT JOIN raros ON raros.col = i").fetchall()
    achadas = []
    for i, j, notas, raras, todas_raras, la, lb in linhas:
        par = x, y = cols_a[i], cols_b[j]
        if not ao_menos(notas, MIN_MANTIDO_NA_AMOSTRA, amostra):
            continue
        tx, ty = a.titulo(x), b.titulo(y)
        periodo = _e_periodo(tx, de_a[x]) and _e_periodo(ty, de_b[y])
        titulo = dobrar(tx) == dobrar(ty) != "" and not nome_de_sem_titulo(tx)
        # Uma nota enorme pesa demais nas linhas da amostra: só decide sem outro indício.
        if not (periodo or titulo) and not (
                ao_menos(la, MIN_MANTIDO_NA_AMOSTRA, totais[0])
                and ao_menos(lb, MIN_MANTIDO_NA_AMOSTRA, totais[1])
                and raras and ao_menos(raras, MIN_FORA_DO_COMUM, todas_raras)):
            continue
        achadas.append(((not titulo, -min(len(de_a[x]), len(de_b[y])), a.colunas.index(x),
                         b.colunas.index(y)), par, periodo))
    return [(par, periodo) for _, par, periodo in sorted(achadas)]


def _dia(texto: str) -> date | None:
    achado = next((m for d in _DATAS if (m := d.fullmatch(texto))), None)
    if achado is None:
        return None
    ano = int(achado["ano"]) + (2000 if len(achado["ano"]) == 2 else 0)
    try:
        return date(ano, int(achado["mes"]), int(achado["dia"])) if ano in ANOS else None
    except ValueError:  # o dia não existe
        return None


def _dias(vistos: frozenset[str], *, poucas: bool = False) -> list[date]:
    """Dos valores, os que são uma data com dia. `poucas`: as curtas valem mesmo sem ser dez."""
    dias = {x: _dia(x) for x in vistos}
    # Um código também se escreve assim. Se um deles não pode ser data, nenhum é.
    numeros = all(int(x[:4]) in ANOS for x in vistos if _8_DIGITOS.fullmatch(x))
    curtas = [x for x in vistos if _3_PARES.fullmatch(x)]
    pares = (poucas or len(curtas) >= MIN_DE_DATAS_CURTAS) and all(dias[x] for x in curtas)
    return [dia for x, dia in dias.items() if dia and (numeros or not _8_DIGITOS.fullmatch(x))
            and (pares or not _3_PARES.fullmatch(x))]


def _e_data(titulo: str, vistos: frozenset[str]) -> bool:
    """Datas com dia: cada lado pode lançar a mesma nota em outro, e elas só parecem concordar.

    O período escrito como o primeiro dia do mês continua sendo período. Escrito como o último, ou
    como um dia só, precisa do título.
    """
    periodo = "periodo" in dobrar(titulo)
    dias = _dias(vistos, poucas=periodo)
    if periodo and (
            len(vistos) == 1 or all((x + timedelta(days=1)).day == 1 for x in dias)):
        return False
    return ao_menos(len(dias), MIN_DE_DATAS, len(vistos)) and any(x.day != 1 for x in dias)


def _e_periodo(titulo: str, vistos: frozenset[str]) -> bool:
    if "periodo" in dobrar(titulo) or all(normalizar_periodo(x) for x in vistos):
        return True
    dias = _dias(vistos)
    return len(dias) == len(vistos) and all(x.day == 1 for x in dias)
