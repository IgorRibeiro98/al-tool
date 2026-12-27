"""Leitura de valores: a mesma regra em Python e em SQL, e o ilegível fora da conciliação."""

from __future__ import annotations

import duckdb
import pytest
from cenario import Cenario

from altool.domain.valores import esta_vazio, ler_valor
from altool.engine.sql_valores import (
    ilegivel_sql,
    usa_ponto_milhar,
    usam_ponto_milhar,
    valor_ou_zero_sql,
    valor_sql,
    vazio_sql,
)

NBSP = "\u00a0"
CASOS = [
    ("1234,56", 1234.56), ("1.234,56", 1234.56), ("12.345.678,90", 12345678.90),
    ("1,234.56", 1234.56), ("R$ 45,96", 45.96), ("R$ -45,96", -45.96), ("-R$ 45,96", -45.96),
    (f"r${NBSP}45,96", 45.96), ("45,96-", -45.96), ("(45,96)", -45.96), ("R$ (1.045,96)", -1045.96),
    (" 45,96 ", 45.96), ("+45,96", 45.96), (",03", 0.03), ("5,", 5.0), ("0", 0.0),
    ("87.349999999999994", 87.35), ("1.5E-2", 0.015), ("1.234.567", 1234567.0),
    ("1.234", 1.234), ("abc", None), ("1,2,3", None), ("12/12/2025", None), ("18%", None),
    ("1R2", None), ("--5", None), ("(45,96", None), ("45,96 C", None),
]
VAZIOS = ["", "NULL", " null ", None, "-", "R$ -", "   "]


def _sql(expr: str, texto: object) -> object:
    return duckdb.connect().execute(
        f"SELECT {expr} FROM (SELECT CAST(? AS VARCHAR) AS x)", [texto]).fetchone()[0]  # type: ignore[index]


@pytest.mark.parametrize("texto,esperado", CASOS)
def test_ler_valor(texto: str, esperado: float | None) -> None:
    aprox = None if esperado is None else pytest.approx(esperado)
    assert ler_valor(texto) == aprox
    assert _sql(valor_sql("x"), texto) == aprox
    assert not esta_vazio(texto) and not _sql(vazio_sql("x"), texto)
    assert _sql(ilegivel_sql("x"), texto) is (esperado is None)


@pytest.mark.parametrize("texto", VAZIOS)
def test_vazio_nao_e_ilegivel(texto: str | None) -> None:
    assert esta_vazio(texto) and ler_valor(texto) is None
    assert _sql(vazio_sql("x"), texto) is True
    assert _sql(ilegivel_sql("x"), texto) is False


@pytest.mark.parametrize("texto,esperado", [("1.234", 1234.0), ("1.234,5", 1234.5), ("-12.345", -12345)])
def test_ponto_milhar(texto: str, esperado: float) -> None:
    assert ler_valor(texto, ponto_milhar=True) == esperado
    assert _sql(valor_sql("x", ponto_milhar=True), texto) == esperado


@pytest.mark.parametrize("texto", [
    *(t for t, _ in CASOS), *VAZIOS, "-1.234", "1.234,5", "-1.234.567,8", "1234.567", "12.34", "-5.",
    "1234.567,8", "1.23,4", "1_000", "nan", "inf", "1e400", "-0", "- 5", "5-", "\u0661"])
@pytest.mark.parametrize("milhar", [False, True])
def test_valor_ou_zero_e_o_mesmo_valor(texto: str | None, milhar: bool) -> None:
    lido = _sql(valor_sql("x", ponto_milhar=milhar), texto)
    esperado = 0.0 if lido is None and esta_vazio(texto) else lido
    assert _sql(valor_ou_zero_sql("x", ponto_milhar=milhar), texto) == esperado


@pytest.mark.parametrize("coluna,esperado", [
    (["1.234", "5,50"], True), (["1.234", "-1.005,50"], True), (["1.234", "5.5"], False),
    (["1.234"], False), (["10.125", "5,50", "87.35"], False), ([], False), ([None], False),
])
def test_usa_ponto_milhar(coluna: list, esperado: bool) -> None:
    con = duckdb.connect()
    con.execute("CREATE TABLE t(v VARCHAR)")
    for x in coluna:
        con.execute("INSERT INTO t VALUES (?)", [x])
    assert usa_ponto_milhar(con, "t", "v") is esperado


def _concilia(tmp_path, a: list, b: list) -> tuple[Cenario, int]:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    ia = c.base("CONTABIL", [["Nota", "Valor"], *([1, v] for v in a)])
    ib = c.base("FISCAL", [["Nota", "Valor"], *([1, v] for v in b)])
    return c, c.conciliar(ia, ib, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))


OK = ("01_Conciliado", "Conciliado")
ILEGIVEL = ("04_Não Avaliado", "Valor ilegível")


def test_usam_ponto_milhar_diz_o_mesmo_de_cada_coluna() -> None:
    escritas = [
        ["1.234", "87,35"], ["1.234,56"], ["(1.234,56)"], ["1.234,56-"], ["R$ 1.234,00"],
        ["-1.234,5", None], ["1,234.56"], ["1,234"], ["1,234", "2.5"], ["1.234"], ["1.234", "87.35"],
        ["1.234,56", "87.35"], ["87.35", "3"], ["a, b"], ["a, b", "1.234"], [",50"], ["5,"],
        ["1\u00a0234,56"], ["1.5E-2", "2,5"], ["", None, "-"], [None], ["1，5"], ["1.234.567"],
    ]
    con = duckdb.connect()
    colunas = [f"c{i}" for i in range(len(escritas))]
    con.execute(f"CREATE TABLE t ({', '.join(f'{c} VARCHAR' for c in colunas)})")
    for linha in range(3):
        con.execute(f"INSERT INTO t VALUES ({', '.join('?' * len(colunas))})",
                    [x[linha] if linha < len(x) else None for x in escritas])
    uma_a_uma = [c for c in colunas if usa_ponto_milhar(con, "t", c)]
    assert usam_ponto_milhar(con, "t", colunas) == uma_a_uma
    assert 0 < len(uma_a_uma) < len(colunas)
    assert usam_ponto_milhar(con, "t", []) == []
    con.execute("DELETE FROM t")
    assert usam_ponto_milhar(con, "t", colunas) == []


def test_milhar_br_concilia(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _concilia(tmp_path, ["1.234,56"], [1234.56])
    assert c.situacao(job) == {"A": [OK], "B": [OK]}


def test_ponto_de_milhar_sem_centavos(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _concilia(tmp_path, ["1.234", "5,50"], [1239.5])
    assert c.situacao(job) == {"A": [OK, OK], "B": [OK]}


def test_ilegivel_dos_dois_lados_nao_concilia(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _concilia(tmp_path, ["abc"], ["xyz"])
    assert c.situacao(job) == {"A": [ILEGIVEL], "B": [ILEGIVEL]}


def test_vazio_vale_zero(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _concilia(tmp_path, [None], [0])
    assert c.situacao(job) == {"A": [OK], "B": [OK]}


def test_ilegivel_nao_contamina_o_grupo(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _concilia(tmp_path, [100, "abc"], [100])
    assert c.situacao(job) == {"A": [OK, ILEGIVEL], "B": [OK]}


def test_aviso_valor_ilegivel(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _concilia(tmp_path, [100, "abc"], [100, "18%"])
    [aviso] = [a for a in c.avisos(job) if a["codigo"] == "VALOR_ILEGIVEL"]
    assert (aviso["severidade"], aviso["quantidade"]) == ("erro", 2)
    assert [(e["lado"], e["chave"], e["valor"]) for e in aviso["exemplos"]] == [
        ("A", "1", "abc"), ("B", "1", "18%")]
