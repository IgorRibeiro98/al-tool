"""Que colunas de valor batem entre as duas bases, nota a nota, e com que sinal. Só lê."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass

import duckdb

from ..domain.constants import EPSILON
from .notas_da_chave import Lado, Par, ao_menos, da_chave, ligar, temporarias, um, usa_milhar
from .sql_valores import valor_ou_zero_sql

MIN_CLARO = 0.5  # das notas em comum, as que batem
MAX_DA_SEGUNDA = 0.5  # do que a primeira bate; a partir daí, é quase empate
MAX_OPCOES = 5
DIFERENCA = 1.00  # em reais, numa nota que bate
# Com até tantos valores diferentes, ao menos tantas linhas para cada um e nenhum acima do que uma
# porcentagem chega, é alíquota. Preços fixos também se repetem, mas passam disso.
MAX_ALIQUOTAS = 20
MIN_LINHAS_POR_ALIQUOTA = 10
MAIOR_ALIQUOTA = 100

# O motor arredonda a diferença na sexta casa; a folga faz o mesmo, sem arredondar cada par.
_LIMITE = repr(DIFERENCA + EPSILON / 2)
_AMOSTRA = 5_000  # linhas; se nelas já há valores diferentes demais, não é alíquota
_COLUNAS_POR_VEZ = 15  # com 60 valores numa consulta só, a leitura demora o triplo


@dataclass(frozen=True)
class OpcaoDeValor:
    a: str
    b: str
    iguais_a: tuple[str, ...]  # outras colunas com o mesmo valor em todas as linhas
    iguais_b: tuple[str, ...]
    batem: int  # notas em que a soma dos dois lados bate
    trocado: int  # idem, com o sinal de B trocado
    com_valor: int  # notas em comum em que nenhum dos dois lados soma zero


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
    aliquota: bool  # não é dinheiro; bateria por acaso com outra assim


@dataclass(frozen=True)
class Numeros:
    """As colunas de valor dos dois lados já lidas; ver `numeros`."""

    a: Mapping[str, _Lida]
    b: Mapping[str, _Lida]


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
    with temporarias(con, *partes_a, *partes_b):
        yield Numeros(_ler(con, a, partes_a, antes.a), _ler(con, b, partes_b, antes.b))


def _ler(
    con: duckdb.DuckDBPyConnection, lado: Lado, partes: Mapping[str, Sequence[str]],
    antes: Mapping[str, _Lida],
) -> dict[str, _Lida]:
    lidas = dict(antes)
    for tabela, colunas in partes.items():
        con.execute(f"CREATE OR REPLACE TEMP TABLE {tabela} AS SELECT rowid AS rid, " + ", ".join(
            valor_ou_zero_sql(f'"{c}"', ponto_milhar=usa_milhar(con, lado, c)) + f" AS n{i}"
            for i, c in enumerate(colunas)) + f' FROM "{lado.tabela}"')
        somas = con.execute("SELECT " + ", ".join(
            f"sum(hash(rid, n{i})), coalesce(max(abs(n{i})), 0)" for i in range(len(colunas)))
            + f" FROM temp.{tabela}").fetchone() or ()
        aliquotas = _aliquotas(
            con, tabela, [i for i, maior in enumerate(somas[1::2]) if maior <= MAIOR_ALIQUOTA])
        for i, (c, soma, maior) in enumerate(
                zip(colunas, somas[::2], somas[1::2], strict=True)):
            # A soma igual só aponta; quem decide é a comparação linha a linha.
            grupo = next((d for d, x in lidas.items() if x.grupo == d and x.soma == soma
                          and _iguais(con, x, tabela, i)), c)
            lidas[c] = _Lida(tabela, i, soma, grupo, maior <= DIFERENCA or i in aliquotas)
    return lidas


def _aliquotas(
    con: duckdb.DuckDBPyConnection, tabela: str, posicoes: Sequence[int]
) -> set[int]:
    """Das `posicoes`, as de poucos valores que se repetem muito, como 17,5 e 12. Zero não conta."""
    def diferentes(quais: Sequence[int], de: str) -> list[int]:
        campos = ", ".join(f"count(DISTINCT n{i}) FILTER (n{i} <> 0)" for i in quais)
        return [int(x) for x in con.execute(f"SELECT {campos} FROM {de}").fetchone() or ()]

    if not posicoes:
        return set()
    # Contar os diferentes de todas as linhas demora: só das que a amostra não descarta.
    amostra = diferentes(posicoes, f"(SELECT * FROM temp.{tabela} LIMIT {_AMOSTRA})")
    poucos = [i for i, n in zip(posicoes, amostra, strict=True) if n <= MAX_ALIQUOTAS]
    if not poucos:
        return set()
    preenchidas = con.execute("SELECT " + ", ".join(
        f"count(*) FILTER (n{i} <> 0)" for i in poucos) + f" FROM temp.{tabela}").fetchone() or ()
    return {i for i, n, linhas in zip(
        poucos, diferentes(poucos, f"temp.{tabela}"), preenchidas, strict=True)
        if n <= MAX_ALIQUOTAS and linhas >= MIN_LINHAS_POR_ALIQUOTA * n}


def _iguais(con: duckdb.DuckDBPyConnection, lida: _Lida, tabela: str, i: int) -> bool:
    iguais = con.execute(
        f"SELECT bool_and(x.n{lida.posicao} IS NOT DISTINCT FROM y.n{i}) "
        f"FROM temp.{lida.tabela} x JOIN temp.{tabela} y USING (rid)").fetchone()
    return bool(iguais and iguais[0])


def valores(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par],
    pedida: Par | None = None, *, lidos: Numeros | None = None,
) -> Valores:
    """Os pares de colunas de valor em que mais notas batem, até `MAX_OPCOES`.

    Alíquota fica de fora, porque bateria em qualquer linha: é a coluna em que nada passa de
    `DIFERENCA`, ou a de poucos valores, até 100, que se repetem muito.

    `pedida` é a que a pessoa escolheu: vem sempre, mesmo sem parecer dinheiro ou sem bater. Se não
    seria candidata, não conta para `clara`. `lidos` são os `numeros` das bases, para quem chama
    mais de uma vez.
    """
    na_chave = {x for x, _ in chave}, {y for _, y in chave}
    candidatas = [[c for c in lado.colunas if c in lado.dinheiro and c not in fora]
                  for lado, fora in zip((a, b), na_chave)]
    if not pedida and not all(candidatas):
        return Valores((), False)
    with abertos(con, a, b, pedida, lidos) as n, temporarias(con, *da_chave("chave")):
        candidatas = [[c for c in cols if not lidas[c].aliquota]
                      for lidas, cols in zip((n.a, n.b), candidatas)]
        if not pedida and not all(candidatas):
            return Valores((), False)
        em_comum = ligar(con, a, b, chave, "chave").em_comum
        # Uma coluna por conteúdo; a pedida fala pelas idênticas a ela.
        grupos_a, grupos_b = (
            _por_conteudo(lado, [*cols, *([pedida[i]] if pedida and pedida[i] not in cols else [])])
            for i, (lado, cols) in enumerate(zip((n.a, n.b), candidatas)))
        notas = _bater(con, n, "chave", [g[0] for g in grupos_a], [g[0] for g in grupos_b])
    opcoes: list[OpcaoDeValor] = []
    a_pedida: OpcaoDeValor | None = None
    for ga in grupos_a:
        for gb in grupos_b:
            batem, trocado, com_valor = notas[ga[0], gb[0]]
            e_a_pedida = pedida is not None and pedida[0] in ga and pedida[1] in gb
            x, y = pedida if pedida and e_a_pedida else (ga[0], gb[0])
            opcao = OpcaoDeValor(x, y, tuple(c for c in ga if c != x),
                                 tuple(c for c in gb if c != y), batem, trocado, com_valor)
            if e_a_pedida:
                a_pedida = opcao
            if max(batem, trocado) and ga[0] in candidatas[0] and gb[0] in candidatas[1]:
                opcoes.append(opcao)
    opcoes.sort(key=que_batem, reverse=True)  # no empate, fica a ordem da planilha
    primeira, segunda = (*map(que_batem, opcoes[:2]), 0, 0)[:2]
    clara = (primeira > 0 and ao_menos(primeira, MIN_CLARO, em_comum)
             and segunda < MAX_DA_SEGUNDA * primeira)
    mostradas = opcoes[:MAX_OPCOES]
    if a_pedida and a_pedida not in mostradas:
        mostradas.append(a_pedida)
    return Valores(tuple(mostradas), clara)


def que_batem(opcao: OpcaoDeValor) -> int:
    return max(opcao.batem, opcao.trocado)


def _por_conteudo(lidas: Mapping[str, _Lida], colunas: Sequence[str]) -> list[list[str]]:
    grupos: dict[str, list[str]] = {}
    for c in colunas:
        grupos.setdefault(lidas[c].grupo, []).append(c)
    return list(grupos.values())


@contextmanager
def abertos(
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
) -> dict[Par, tuple[int, int, int]]:
    """Em quantas notas de `ligar` cada par de colunas bate, com o mesmo sinal e com o trocado, e
    quantas têm valor nos dois lados.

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
    with temporarias(con, "_cz_somas", *(f"{t}_s" for _, t in partes)):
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
        achadas: dict[Par, tuple[int, int, int]] = {}
        for ca in colunas_a:
            ra = refs[0][ca]
            linha = con.execute("SELECT " + ", ".join(
                f"count(*) FILTER (abs({ra} - {refs[1][cb]}) <= {_LIMITE}), "
                f"count(*) FILTER (abs({ra} + {refs[1][cb]}) <= {_LIMITE}), "
                f"count({ra} + {refs[1][cb]})" for cb in colunas_b)
                + " FROM temp._cz_somas").fetchone() or ()
            for k, cb in enumerate(colunas_b):
                batem, trocado, com_valor = linha[3 * k:3 * k + 3]
                achadas[ca, cb] = (int(batem), int(trocado), int(com_valor))
    return achadas


def notas_que_batem(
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
    return um(con, "SELECT count(*) FROM (SELECT g FROM ("
                   "SELECT g, coalesce(a.soma, 0) AS va, coalesce(b.soma, 0) AS vb "
                   f"FROM {somas('a', lidos.a[valor.a])} a "
                   f"FULL JOIN {somas('b', lidos.b[valor.b])} b USING (g, chave)) "
                   f"WHERE abs(va) > {EPSILON!r} OR abs(vb) > {EPSILON!r} GROUP BY g "
                   f"HAVING bool_and(abs(va) > {EPSILON!r} AND abs(vb) > {EPSILON!r} "
                   f"AND abs({diferenca}) <= {_LIMITE}))")
