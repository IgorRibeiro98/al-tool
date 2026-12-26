"""As notas que uma chave liga entre as duas bases, como na conciliação. Só lê."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field

import duckdb

from .sql_chaves import chave_sql
from .sql_valores import usa_ponto_milhar


@dataclass(frozen=True)
class Lado:
    """Uma base. `monetarias` é um subconjunto de `dinheiro`."""

    tabela: str
    colunas: tuple[str, ...]  # da planilha, na ordem dela; sem as do app
    dinheiro: frozenset[str]  # marcadas na base, ou que parecem dinheiro
    monetarias: frozenset[str]  # só as marcadas: comparam por valor na chave
    milhar: frozenset[str]  # "1.234" é 1234
    titulos: Mapping[str, str] = field(default_factory=dict)  # os da planilha, das que têm

    def titulo(self, coluna: str) -> str:
        return self.titulos.get(coluna) or coluna


Par = tuple[str, str]  # (coluna de A, coluna de B)


@dataclass(frozen=True)
class Contagem:
    """Nota é um grupo da chave inteira: a que está em duas divisões conta duas vezes."""

    notas_a: int
    em_comum: int
    linhas_a: int  # com par, como `linhas_b`
    linhas_b: int


def contar(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par]
) -> Contagem:
    """O que a `chave` liga, como a conciliação ligaria."""
    with temporarias(con, *da_chave("chave")):
        return ligar(con, a, b, chave, "chave")


def perdidas(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par]
) -> int:
    """Notas em comum pela principal, que é `chave[0]`, que ficam sem par com a `chave` inteira.

    A diferença entre duas `contar` não serve: nela, a nota em duas divisões conta duas vezes.
    """
    with temporarias(con, *da_chave("so"), *da_chave("com")):
        so = ligar(con, a, b, chave[:1], "so")
        ligar(con, a, b, chave, "com")
        return so.em_comum - mantidas(con)


def mantidas(con: duckdb.DuckDBPyConnection) -> int:
    """Das notas em comum em "so", as que ainda têm par em "com"."""
    return um(con, "SELECT count(DISTINCT s.g) FROM temp._cz_so_a s "
                   "SEMI JOIN temp._cz_com_a USING (rid)")


def da_chave(nome: str) -> tuple[str, ...]:
    """As tabelas de `ligar`, por lado: as linhas com par (rid, g) e a chave de todas."""
    return tuple(f"_cz_{nome}_{x}" for x in ("a", "b", "ka", "kb", "g"))


def ligar(
    con: duckdb.DuckDBPyConnection, a: Lado, b: Lado, chave: Sequence[Par], nome: str
) -> Contagem:
    """Numera as notas em comum (`g`) e guarda as linhas delas."""
    por_valor = [x in a.monetarias or y in b.monetarias for x, y in chave]
    for lado, k, colunas in ((a, "ka", [x for x, _ in chave]), (b, "kb", [y for _, y in chave])):
        milhar = [v and usa_milhar(con, lado, c) for c, v in zip(colunas, por_valor, strict=True)]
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
    return Contagem(um(con, f"SELECT count(DISTINCT chave) FROM temp._cz_{nome}_ka"), *(
        um(con, f"SELECT count(*) FROM temp._cz_{nome}_{x}") for x in "gab"))


def usa_milhar(con: duckdb.DuckDBPyConnection, lado: Lado, coluna: str) -> bool:
    """`lado.milhar` só diz das de dinheiro; das outras, é preciso olhar."""
    if coluna in lado.dinheiro:
        return coluna in lado.milhar
    return usa_ponto_milhar(con, lado.tabela, coluna)


def ao_menos(n: int, parte: float, total: int) -> bool:
    """`n` é ao menos essa `parte` do `total`, sem o erro da conta com decimais."""
    return n >= parte * total - 1e-6


@contextmanager
def temporarias(con: duckdb.DuckDBPyConnection, *tabelas: str) -> Iterator[None]:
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


def um(con: duckdb.DuckDBPyConnection, sql: str) -> int:
    return int(con.execute(sql).fetchone()[0])  # type: ignore[index]
