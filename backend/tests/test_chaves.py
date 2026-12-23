"""Normalização das chaves: a mesma regra em Python e SQL, e o efeito no resultado."""

from __future__ import annotations

from datetime import datetime

import duckdb
import pytest
from cenario import Cenario

from altool.domain.chaves import normalizar_parte
from altool.engine.sql_chaves import chave_sql, parte_sql

ACESSO = "35250111222333000181550010000012341000012345"
TEXTO = [
    ("000123", "123"), ("123 ", "123"), ("10sp", "10SP"), ("a  b\u00a0c", "A B C"),
    ("16/12/2025", "2025-12-16"), ("16.12.2025", "2025-12-16"), ("6/1/2025", "2025-01-06"),
    ("2025-12-16", "2025-12-16"), ("2025-12-16 10:00:00", "2025-12-16"),
    ("16/12/2025 10:00", "2025-12-16"), ("16/12/25", "16/12/25"), ("45/12/2025", "45/12/2025"),
    ("4501-1", "4501-1"), ("0", "0"), ("000", "0"), ("0" + ACESSO, ACESSO), (ACESSO, ACESSO),
    ("çã", "ÇÃ"), ("", None), (" null ", None), (None, None),
]
VALOR = [
    ("0", "0"), ("0.00", "0"), ("100", "100"), ("100,00", "100"), ("87.349999999999994", "87,35"),
    ("0.10", "0,1"), ("-0.001", "0"), ("-45,96", "-45,96"), ("1200", "1200"),
    ("1.234,50", "1234,5"), ("", "0"), (None, "0"), ("abc", "ABC"),
]


def _sql(expr: str, texto: object) -> object:
    return duckdb.connect().execute(
        f"SELECT {expr} FROM (SELECT CAST(? AS VARCHAR) AS x)", [texto]).fetchone()[0]  # type: ignore[index]


@pytest.mark.parametrize("texto,esperado", TEXTO)
def test_parte_texto(texto: str | None, esperado: str | None) -> None:
    assert normalizar_parte(texto) == esperado
    assert _sql(parte_sql("x"), texto) == esperado


@pytest.mark.parametrize("texto,esperado", VALOR)
def test_parte_valor(texto: str | None, esperado: str) -> None:
    assert normalizar_parte(texto, valor=True) == esperado
    assert _sql(parte_sql("x", valor=True), texto) == esperado


def test_parte_vazia_invalida_a_chave() -> None:
    con = duckdb.connect()
    con.execute("CREATE TABLE t AS SELECT * FROM (VALUES ('10sp','007'),('10SP',NULL)) v(d,n)")
    assert con.execute(f"SELECT {chave_sql(['d', 'n'])} FROM t").fetchall() == [("10SP_7",), (None,)]


OK = ("01_Conciliado", "Conciliado")
SEM_CHAVE = ("03_Não Encontrado", "Sem chave")
NAO_ACHOU = ("03_Não Encontrado", "Não encontrado")


def test_chave_com_data_da_planilha(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Div", "Data", "Nota", "Valor"], ["10SP", datetime(2025, 9, 2), 7, 10]])
    b = c.base("FISCAL", [["Div", "Data", "Nota", "Valor"], ["10sp ", "02/09/2025", "0007", 10]])
    k = ["div", "data", "nota"]
    job = c.conciliar(a, b, chaves=[(k, k)], valor=("valor", "valor"))
    assert c.situacao(job) == {"A": [OK], "B": [OK]}
    assert {x["CHAVE_1"] for x in c.linhas(job)} == {"10SP_2025-09-02_7"}


def _div_nota(tmp_path, a: list[list], b: list[list], **kw) -> tuple[Cenario, int]:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    cab = ["Div", "Nota", "Doc", "Valor"]
    chaves = kw.pop("chaves", [(["div", "nota"], ["div", "nota"])])
    job = c.conciliar(c.base("CONTABIL", [cab, *a]), c.base("FISCAL", [cab, *b]),
                      chaves=chaves, valor=("valor", "valor"), **kw)
    return c, job


def test_nota_vazia_nao_casa(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _div_nota(tmp_path, [["X", None, 1, 60], ["X", "NULL", 2, 40]], [["X", " ", 3, 100]])
    assert c.situacao(job) == {"A": [SEM_CHAVE, SEM_CHAVE], "B": [SEM_CHAVE]}
    [aviso] = [a for a in c.avisos(job) if a["codigo"] == "SEM_CHAVE"]
    assert (aviso["severidade"], aviso["quantidade"]) == ("alerta", 3)
    assert "Base A: 2 (soma 100,00)" in aviso["mensagem"]


def test_segunda_chave_salva_linha_sem_a_primeira(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _div_nota(
        tmp_path, [["X", None, 55, 10]], [["X", 8, 55, 10]],
        chaves=[(["div", "nota"], ["div", "nota"]), (["doc"], ["doc"])])
    assert [(x["status"], x["key_id"]) for x in c.linhas(job)] == [("01_Conciliado", "CHAVE_2")] * 2


def test_linha_de_total_fica_fora(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _div_nota(tmp_path, [["X", 1, 1, 10], [None, None, None, 10]], [["X", 1, 1, 10], ["X", 2, 1, 5]])
    assert c.situacao(job) == {"A": [OK, SEM_CHAVE], "B": [OK, NAO_ACHOU]}


def test_valor_na_chave_compara_como_numero(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [1, "1.045,90"]])
    b = c.base("FISCAL", [["Nota", "Valor"], [1, 1045.9]])
    c.marcar_monetaria(b, "valor")
    job = c.conciliar(a, b, chaves=[(["nota", "valor"], ["nota", "valor"])], valor=("valor", "valor"))
    assert c.situacao(job) == {"A": [OK], "B": [OK]}
    assert c.linhas(job)[0]["CHAVE_1"] == "1_1045,9"
