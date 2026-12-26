"""O que os dados de duas bases dizem sobre como conciliá-las. Só lê; quem decide é a pessoa.

As contagens são exatas e usam a chave do motor (`sql_chaves`). A amostra só descarta colunas.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from math import log

import duckdb

from ..domain.constants import EPSILON
from ..domain.nomes_de_coluna import dobrar, nome_de_sem_titulo
from ..domain.periodo import normalizar_periodo
from .sql_chaves import chave_sql, parte_sql
from .sql_valores import usa_ponto_milhar, valor_ou_zero_sql, valor_sql

MIN_EM_COMUM = 100
MIN_DO_MENOR = 0.5  # parte dos valores do lado menor que existe no outro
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
MIN_FORA_DO_COMUM = 0.5  # das notas com um valor que não é o mais comum, as que concordam
MIN_CLARO = 0.5  # das notas em comum, as que batem
MAX_DA_SEGUNDA = 0.5  # do que a primeira bate; a partir daí, é quase empate
MAX_OPCOES = 5
DIFERENCA = 1.00  # em reais, numa nota que bate

# O motor arredonda a diferença na sexta casa; a folga faz o mesmo, sem arredondar cada par.
_LIMITE = repr(DIFERENCA + EPSILON / 2)
_COLUNAS_POR_VEZ = 15  # com 60 valores numa consulta só, a leitura demora o triplo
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


@dataclass(frozen=True)
class Contagem:
    """Nota é um grupo da chave inteira: a que está em duas divisões conta duas vezes."""

    notas_a: int
    em_comum: int
    linhas_a: int  # com par, como `linhas_b`
    linhas_b: int


@dataclass(frozen=True)
class OpcaoDeValor:
    a: str
    b: str
    iguais_a: tuple[str, ...]  # outras colunas com o mesmo valor em todas as linhas
    iguais_b: tuple[str, ...]
    batem: int  # notas em que a soma dos dois lados bate
    trocado: int  # idem, com o sinal de B trocado


@dataclass(frozen=True)
class Valores:
    opcoes: tuple[OpcaoDeValor, ...]  # a que mais bate antes
    clara: bool  # a primeira pode vir preenchida


@dataclass(frozen=True)
class _Lida:
    """Uma coluna de valor já lida: está em `n{posicao}` da tabela temporária."""

    tabela: str
    posicao: int
    soma: object  # das linhas embaralhadas; diferente, o conteúdo também é
    grupo: str  # a primeira coluna de conteúdo idêntico, que pode ser ela


@dataclass(frozen=True)
class Numeros:
    """As colunas de valor dos dois lados já lidas; ver `numeros`."""

    a: Mapping[str, _Lida]
    b: Mapping[str, _Lida]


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


def contar(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par]
) -> Contagem:
    """O que a `chave` liga, como a conciliação ligaria."""
    with _temporarias(con, *_da_chave("chave")):
        return _ligar(con, a, b, chave, "chave")


def perdidas(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par]
) -> int:
    """Notas em comum pela principal, que é `chave[0]`, que ficam sem par com a `chave` inteira.

    A diferença entre duas `contar` não serve: nela, a nota em duas divisões conta duas vezes.
    """
    with _temporarias(con, *_da_chave("so"), *_da_chave("com")):
        so = _ligar(con, a, b, chave[:1], "so")
        _ligar(con, a, b, chave, "com")
        return so.em_comum - _mantidas(con)


def _mantidas(con: duckdb.DuckDBPyConnection) -> int:
    """Das notas em comum em "so", as que ainda têm par em "com"."""
    return _um(con, "SELECT count(DISTINCT s.g) FROM temp._cz_so_a s "
                    "SEMI JOIN temp._cz_com_a USING (rid)")


def _da_chave(nome: str) -> tuple[str, ...]:
    """As tabelas de `_ligar`, por lado: as linhas com par (rid, g) e a chave de todas."""
    return tuple(f"_cz_{nome}_{x}" for x in ("a", "b", "ka", "kb", "g"))


def _ligar(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par], nome: str
) -> Contagem:
    """Numera as notas em comum (`g`) e guarda as linhas delas."""
    por_valor = [x in a.monetarias or y in b.monetarias for x, y in chave]
    for lado, k, colunas in ((a, "ka", [x for x, _ in chave]), (b, "kb", [y for _, y in chave])):
        milhar = [v and _usa_milhar(con, lado, c) for c, v in zip(colunas, por_valor, strict=True)]
        con.execute(
            f"CREATE OR REPLACE TEMP TABLE _cz_{nome}_{k} AS SELECT rowid AS rid, "
            f'{chave_sql(colunas, valores=por_valor, milhar=milhar)} AS chave FROM "{lado.tabela}"')
    con.execute(
        f"CREATE OR REPLACE TEMP TABLE _cz_{nome}_g AS SELECT chave, row_number() OVER () AS g "
        f"FROM (SELECT DISTINCT chave FROM temp._cz_{nome}_ka) "
        f"SEMI JOIN temp._cz_{nome}_kb USING (chave)")
    for x in "ab":
        con.execute(f"CREATE OR REPLACE TEMP TABLE _cz_{nome}_{x} AS SELECT rid, g "
                    f"FROM temp._cz_{nome}_k{x} JOIN temp._cz_{nome}_g USING (chave)")
    return Contagem(_um(con, f"SELECT count(DISTINCT chave) FROM temp._cz_{nome}_ka"), *(
        _um(con, f"SELECT count(*) FROM temp._cz_{nome}_{x}") for x in "gab"))


@contextmanager
def numeros(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, pedida: Par | None = None
) -> Iterator[Numeros]:
    """Lê as colunas de dinheiro, e a `pedida`, uma vez só para várias chamadas de `valores` e
    `protecoes`: é a parte cara, e não depende da chave."""
    de_a, de_b = ([c for c in lado.colunas
                   if c in lado.dinheiro or (pedida and c == pedida[i])]
                  for i, lado in enumerate((a, b)))
    with _lendo(con, a, b, de_a, de_b, Numeros({}, {})) as n:
        yield n


@contextmanager
def _lendo(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, de_a: Sequence[str], de_b: Sequence[str],
    antes: Numeros,
) -> Iterator[Numeros]:
    """`antes`, que continua como está, mais as colunas `de_a` e `de_b`."""
    partes_a, partes_b = (
        {f"_cz_n{x}{len(ja) + i}": colunas[i:i + _COLUNAS_POR_VEZ]
         for i in range(0, len(colunas), _COLUNAS_POR_VEZ)}
        for x, ja, colunas in (("a", antes.a, de_a), ("b", antes.b, de_b)))
    with _temporarias(con, *partes_a, *partes_b):
        yield Numeros(_ler(con, a, partes_a, antes.a), _ler(con, b, partes_b, antes.b))


def _ler(
    con: duckdb.DuckDBPyConnection, lado: Lado, partes: Mapping[str, Sequence[str]],
    antes: Mapping[str, _Lida],
) -> dict[str, _Lida]:
    lidas = dict(antes)
    for tabela, colunas in partes.items():
        con.execute(f"CREATE OR REPLACE TEMP TABLE {tabela} AS SELECT rowid AS rid, " + ", ".join(
            valor_ou_zero_sql(f'"{c}"', ponto_milhar=_usa_milhar(con, lado, c)) + f" AS n{i}"
            for i, c in enumerate(colunas)) + f' FROM "{lado.tabela}"')
        somas = con.execute("SELECT " + ", ".join(
            f"sum(hash(rid, n{i}))" for i in range(len(colunas)))
            + f" FROM temp.{tabela}").fetchone() or ()
        for i, (c, soma) in enumerate(zip(colunas, somas, strict=True)):
            # A soma igual só aponta; quem decide é a comparação linha a linha.
            grupo = next((d for d, x in lidas.items() if x.grupo == d and x.soma == soma
                          and _iguais(con, x, tabela, i)), c)
            lidas[c] = _Lida(tabela, i, soma, grupo)
    return lidas


def _iguais(con: duckdb.DuckDBPyConnection, lida: _Lida, tabela: str, i: int) -> bool:
    iguais = con.execute(
        f"SELECT bool_and(x.n{lida.posicao} IS NOT DISTINCT FROM y.n{i}) "
        f"FROM temp.{lida.tabela} x JOIN temp.{tabela} y USING (rid)").fetchone()
    return bool(iguais and iguais[0])


def _usa_milhar(con: duckdb.DuckDBPyConnection, lado: Lado, coluna: str) -> bool:
    """`lado.milhar` só diz das de dinheiro; das outras, é preciso olhar."""
    if coluna in lado.dinheiro:
        return coluna in lado.milhar
    return usa_ponto_milhar(con, lado.tabela, coluna)


def valores(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par],
    pedida: Par | None = None, *, lidos: Numeros | None = None,
) -> Valores:
    """Os pares de colunas de valor em que mais notas batem, até `MAX_OPCOES`.

    `pedida` é a que a pessoa escolheu: vem sempre, mesmo sem parecer dinheiro ou sem bater. Sem
    parecer dinheiro, não conta para `clara`. `lidos` são os `numeros` das bases, para quem chama
    mais de uma vez.
    """
    da_chave = {x for x, _ in chave}, {y for _, y in chave}
    candidatas = [[c for c in lado.colunas if c in lado.dinheiro and c not in fora]
                  for lado, fora in zip((a, b), da_chave)]
    if not pedida and not all(candidatas):
        return Valores((), False)
    with _abertos(con, a, b, pedida, lidos) as n, _temporarias(con, *_da_chave("chave")):
        em_comum = _ligar(con, a, b, chave, "chave").em_comum
        # Uma coluna por conteúdo; a pedida fala pelas idênticas a ela.
        grupos_a, grupos_b = (
            _por_conteudo(lado, [*cols, *([pedida[i]] if pedida and pedida[i] not in cols else [])])
            for i, (lado, cols) in enumerate(zip((n.a, n.b), candidatas)))
        notas = _bater(con, n, "chave", [g[0] for g in grupos_a], [g[0] for g in grupos_b])
    opcoes: list[OpcaoDeValor] = []
    a_pedida: OpcaoDeValor | None = None
    for ga in grupos_a:
        for gb in grupos_b:
            batem, trocado = notas[ga[0], gb[0]]
            e_a_pedida = pedida is not None and pedida[0] in ga and pedida[1] in gb
            x, y = pedida if pedida and e_a_pedida else (ga[0], gb[0])
            opcao = OpcaoDeValor(x, y, tuple(c for c in ga if c != x),
                                 tuple(c for c in gb if c != y), batem, trocado)
            if e_a_pedida:
                a_pedida = opcao
            if max(batem, trocado) and ga[0] in candidatas[0] and gb[0] in candidatas[1]:
                opcoes.append(opcao)
    opcoes.sort(key=_que_batem, reverse=True)  # no empate, fica a ordem da planilha
    primeira, segunda = (*map(_que_batem, opcoes[:2]), 0, 0)[:2]
    clara = (primeira > 0 and _ao_menos(primeira, MIN_CLARO, em_comum)
             and segunda < MAX_DA_SEGUNDA * primeira)
    mostradas = opcoes[:MAX_OPCOES]
    if a_pedida and a_pedida not in mostradas:
        mostradas.append(a_pedida)
    return Valores(tuple(mostradas), clara)


def _que_batem(opcao: OpcaoDeValor) -> int:
    return max(opcao.batem, opcao.trocado)


def _ao_menos(n: int, parte: float, total: int) -> bool:
    """`n` é ao menos essa `parte` do `total`, sem o erro da conta com decimais."""
    return n >= parte * total - 1e-6


def _por_conteudo(lidas: Mapping[str, _Lida], colunas: Sequence[str]) -> list[list[str]]:
    grupos: dict[str, list[str]] = {}
    for c in colunas:
        grupos.setdefault(lidas[c].grupo, []).append(c)
    return list(grupos.values())


@contextmanager
def _abertos(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, pedida: Par | None, lidos: Numeros | None
) -> Iterator[Numeros]:
    """Os `lidos`, com a `pedida` se falta neles; sem eles, lê tudo."""
    if lidos is None:
        with numeros(con, a, b, pedida) as n:
            yield n
        return
    faltam = [[pedida[i]] if pedida and pedida[i] not in lidas else []
              for i, lidas in enumerate((lidos.a, lidos.b))]
    with _lendo(con, a, b, faltam[0], faltam[1], lidos) as n:
        yield n


def _bater(
    con: duckdb.DuckDBPyConnection, lidos: Numeros, nome: str,
    colunas_a: Sequence[str], colunas_b: Sequence[str],
) -> dict[Par, tuple[int, int]]:
    """Em quantas notas de `_ligar` cada par de colunas bate: com o mesmo sinal e com o trocado.

    As somas e a diferença são as do motor. A nota que soma zero num dos lados não prova nada.
    """
    somas: list[str] = []
    refs: list[dict[str, str]] = [{}, {}]
    partes: dict[tuple[int, str], list[str]] = {}
    for i, (lidas, colunas) in enumerate(((lidos.a, colunas_a), (lidos.b, colunas_b))):
        for c in colunas:
            refs[i][c] = f"{'ab'[i]}{len(refs[i])}"
            partes.setdefault((i, lidas[c].tabela), []).append(
                f"round(sum(n{lidas[c].posicao}), 6) AS {refs[i][c]}")
    with _temporarias(con, "_cz_somas", *(f"{t}_s" for _, t in partes)):
        for (i, tabela), campos in partes.items():
            con.execute(
                f"CREATE OR REPLACE TEMP TABLE {tabela}_s AS SELECT g, {', '.join(campos)} "
                f"FROM temp.{tabela} JOIN temp._cz_{nome}_{'ab'[i]} USING (rid) GROUP BY g")
            somas.append(f"temp.{tabela}_s")
        con.execute(
            "CREATE OR REPLACE TEMP TABLE _cz_somas AS SELECT " + ", ".join(
                f"CASE WHEN abs({r}) > {EPSILON!r} THEN {r} END AS {r}"
                for do_lado in refs for r in do_lado.values())
            + f" FROM {somas[0]}" + "".join(f" JOIN {t} USING (g)" for t in somas[1:]))
        achadas: dict[Par, tuple[int, int]] = {}
        for ca in colunas_a:
            ra = refs[0][ca]
            linha = con.execute("SELECT " + ", ".join(
                f"count(*) FILTER (abs({ra} - {refs[1][cb]}) <= {_LIMITE}), "
                f"count(*) FILTER (abs({ra} + {refs[1][cb]}) <= {_LIMITE})" for cb in colunas_b)
                + " FROM temp._cz_somas").fetchone() or ()
            for k, cb in enumerate(colunas_b):
                achadas[ca, cb] = (int(linha[2 * k]), int(linha[2 * k + 1]))
    return achadas


def _notas_que_batem(
    con: duckdb.DuckDBPyConnection, lidos: Numeros, valor: OpcaoDeValor
) -> int:
    """Das notas em comum em "so", as que batem em "com": todo o valor delas está em grupos que
    batem. O grupo que soma zero nos dois lados, ou num lado sem par, não ajuda nem atrapalha.
    """
    def somas(x: str, lida: _Lida) -> str:
        return (f"(SELECT s.g, k.chave, coalesce(round(sum(n{lida.posicao}), 6), 0) AS soma "
                f"FROM temp._cz_so_{x} s JOIN temp.{lida.tabela} USING (rid) "
                f"JOIN temp._cz_com_k{x} k USING (rid) GROUP BY ALL)")

    diferenca = "va + vb" if valor.trocado > valor.batem else "va - vb"
    return _um(con, "SELECT count(*) FROM (SELECT g FROM ("
                    "SELECT g, coalesce(a.soma, 0) AS va, coalesce(b.soma, 0) AS vb "
                    f"FROM {somas('a', lidos.a[valor.a])} a "
                    f"FULL JOIN {somas('b', lidos.b[valor.b])} b USING (g, chave)) "
                    f"WHERE abs(va) > {EPSILON!r} OR abs(vb) > {EPSILON!r} GROUP BY g "
                    f"HAVING bool_and(abs(va) > {EPSILON!r} AND abs(vb) > {EPSILON!r} "
                    f"AND abs({diferenca}) <= {_LIMITE}))")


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
    with (_abertos(con, a, b, None, lidos) as n,
          _temporarias(con, *_da_chave("so"), *_da_chave("com"))):
        so = _ligar(con, a, b, [principal], "so")
        candidatas = _que_concordam(con, a, b, de_a, de_b) if so.em_comum else []
        if not candidatas:
            return []
        v = da_principal or valores(con, a, b, [principal], lidos=n)
        clara = v.opcoes[0] if v.clara else None

        def serve(conjunto: list[Par]) -> bool:
            com = _ligar(con, a, b, [principal, *conjunto], "com")
            if not (_ao_menos(_mantidas(con), MIN_MANTIDO, so.em_comum)
                    and _ao_menos(com.linhas_a, MIN_MANTIDO, so.linhas_a)
                    and _ao_menos(com.linhas_b, MIN_MANTIDO, so.linhas_b)):
                return False
            return clara is None or _ao_menos(
                _notas_que_batem(con, n, clara), 1 - MAX_PERDA, _que_batem(clara))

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
    passo = max(1, -(-_um(con, f'SELECT count(*) FROM "{lado.tabela}"') // AMOSTRA))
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
        if 1 <= len(vistos) <= MAX_VALORES:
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
    with _temporarias(con, "_cz_ca", "_cz_cb"):
        passo = max(1, _um(con, "SELECT count(*) FROM temp._cz_so_g") // NOTAS_NA_AMOSTRA)
        for lado, x, colunas in ((a, "a", cols_a), (b, "b", cols_b)):
            con.execute(
                f"CREATE OR REPLACE TEMP TABLE _cz_c{x} AS SELECT g, col, "
                f"{parte_sql('v')} AS valor, sum(n) AS linhas "
                "FROM (SELECT g, col, v, count(*) AS n FROM ("
                f'{_celulas_sql(colunas)}, g FROM "{lado.tabela}" t JOIN temp._cz_so_{x} s '
                "ON s.rid = t.rowid JOIN temp._cz_so_g USING (g) "
                f"WHERE hash(_cz_so_g.chave) % {passo} = 0) GROUP BY ALL) GROUP BY ALL")
        totais = [_um(con, f"SELECT coalesce(sum(linhas), 0) FROM temp._cz_c{x} WHERE col = 0")
                  for x in "ab"]
        amostra = _um(con, "SELECT count(DISTINCT g) FROM temp._cz_ca")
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
        periodo = _e_periodo(x, de_a[x]) and _e_periodo(y, de_b[y])
        titulo = dobrar(x) == dobrar(y) and not nome_de_sem_titulo(x)
        if not _ao_menos(notas, MIN_MANTIDO_NA_AMOSTRA, amostra):
            continue
        # Uma nota enorme pesa demais nas linhas da amostra: só decide sem outro indício.
        if not (periodo or titulo) and not (
                _ao_menos(la, MIN_MANTIDO_NA_AMOSTRA, totais[0])
                and _ao_menos(lb, MIN_MANTIDO_NA_AMOSTRA, totais[1])
                and raras and _ao_menos(raras, MIN_FORA_DO_COMUM, todas_raras)):
            continue
        achadas.append(((not titulo, -min(len(de_a[x]), len(de_b[y])), a.colunas.index(x),
                         b.colunas.index(y)), par, periodo))
    return [(par, periodo) for _, par, periodo in sorted(achadas)]


def _e_periodo(coluna: str, vistos: frozenset[str]) -> bool:
    return "periodo" in dobrar(coluna) or all(normalizar_periodo(x) for x in vistos)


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
