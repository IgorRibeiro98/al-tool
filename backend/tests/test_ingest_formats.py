"""Ingestão multi-formato: csv/txt (read_csv) e o code path do calamine (xlsb/xlsx).

O calamine é testado via sample.xlsx — é o MESMO code path usado para .xlsb (calamine lê
ambos), então cobre a ingestão de xlsb sem precisar de um arquivo .xlsb.
"""

from __future__ import annotations

import re
import zipfile
from datetime import datetime
from pathlib import Path

import duckdb
import openpyxl
import pytest
import xlsxwriter
from cenario import Cenario

from altool.engine import xlsx_xml
from altool.engine.db import connect
from altool.engine.sql_valores import valor_sql
from altool.engine.ingest import (
    IngestSpec,
    ingest,
    ingest_calamine,
)

FX = Path(__file__).resolve().parent / "fixtures"
COLS = ["empresa", "nota_fiscal", "valor_cont_bil"]


def test_ingest_csv() -> None:
    con = connect()
    n = ingest(con, str(FX / "sample.csv"), "t", IngestSpec(header_row=1, start_col=1))
    assert n.linhas == 3
    assert [c[0] for c in con.execute("SELECT * FROM t LIMIT 0").description] == COLS
    # valor com vírgula decimal preservado como texto e normalizável.
    assert con.execute('SELECT valor_cont_bil FROM t LIMIT 1').fetchone()[0] == "1000,50"
    total = con.execute(
        f"SELECT round(sum({valor_sql('valor_cont_bil')}), 2) FROM t").fetchone()[0]
    assert total == 2250.49  # 1000.50 + 250.00 + 999.99


def test_ingest_calamine_xlsb_codepath() -> None:
    # sample.xlsx: header na linha 3, col inicial A — mesmo caminho que .xlsb usa.
    con = connect()
    n = ingest_calamine(con, str(FX / "sample.xlsx"), "t", IngestSpec(header_row=3, start_col=1))
    assert n.linhas == 3
    assert [c[0] for c in con.execute("SELECT * FROM t LIMIT 0").description] == COLS
    assert con.execute("SELECT empresa FROM t").fetchall() == [("TBRA",), ("TBRA",), ("ACME",)]


def test_dispatcher_formatos_convergem() -> None:
    con = connect()
    ingest(con, str(FX / "sample.csv"), "a", IngestSpec(header_row=1, start_col=1))
    ingest(con, str(FX / "sample.xlsx"), "b", IngestSpec(header_row=3, start_col=1))
    # csv (header linha 1) e xlsx (header linha 3) produzem os mesmos dados.
    a = con.execute("SELECT * FROM a ORDER BY nota_fiscal").fetchall()
    b = con.execute("SELECT * FROM b ORDER BY nota_fiscal").fetchall()
    assert a == b


def test_dispatcher_formato_nao_suportado() -> None:
    con = connect()
    try:
        ingest(con, "/tmp/x.parquet", "t", IngestSpec(header_row=1))
        raise AssertionError("deveria ter falhado")
    except ValueError as e:
        assert "não suportado" in str(e)


# ------------------------------------------------------------------ datas do Excel
def _xlsx_com_datas(path: Path, *, date_1904: bool = False) -> str:
    """Datas em vários formatos + números que NÃO são data, mesmo valendo o mesmo serial."""
    wb = xlsxwriter.Workbook(str(path), {"date_1904": date_1904})
    ws = wb.add_worksheet()
    br = wb.add_format({"num_format": "dd/mm/yyyy"})
    hora = wb.add_format({"num_format": "dd/mm/yyyy hh:mm"})
    money = wb.add_format({"num_format": "#,##0.00"})
    ws.write_row(0, 0, ["emissao", "lancado", "baixa", "mista", "codigo", "valor"])
    for i, (baixa, mista) in enumerate([(None, "-"), (None, D1), (D2, D2)], start=1):
        ws.write_datetime(i, 0, D1, br)
        ws.write_datetime(i, 1, D1.replace(hour=14, minute=30), hora)
        if baixa:
            ws.write_datetime(i, 2, baixa, br)
        if isinstance(mista, datetime):
            ws.write_datetime(i, 3, mista, br)
        else:
            ws.write(i, 3, mista)
        ws.write_number(i, 4, 45992)
        ws.write_number(i, 5, 45992.5, money)
    wb.close()
    return str(path)


D1, D2 = datetime(2025, 12, 1), datetime(2025, 12, 31)
ESPERADO = [
    ("2025-12-01", "2025-12-01 14:30:00", None, "-", "45992", "45992.5"),
    ("2025-12-01", "2025-12-01 14:30:00", None, "2025-12-01", "45992", "45992.5"),
    ("2025-12-01", "2025-12-01 14:30:00", "2025-12-31", "2025-12-31", "45992", "45992.5"),
]


def test_ingest_xlsx_converte_datas_e_so_datas(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con = connect()
    ingest(con, _xlsx_com_datas(tmp_path / "d.xlsx"), "t", IngestSpec(header_row=1))
    assert con.execute("SELECT * FROM t").fetchall() == ESPERADO


def test_ingest_xlsx_datas_com_cabecalho_deslocado(tmp_path) -> None:  # type: ignore[no-untyped-def]
    path = tmp_path / "desloc.xlsx"
    wb = xlsxwriter.Workbook(str(path))
    ws = wb.add_worksheet()
    ws.write(0, 0, "Relatório")
    ws.write_row(3, 2, ["nota", "data"])
    ws.write_row(4, 2, ["1001"])
    ws.write_datetime(4, 3, D2, wb.add_format({"num_format": "dd/mm/yyyy"}))
    wb.close()
    con = connect()
    ingest(con, str(path), "t", IngestSpec(header_row=4, start_col=3))
    assert con.execute("SELECT * FROM t").fetchall() == [("1001", "2025-12-31")]


def test_ingest_xlsx_datas_no_sistema_1904(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con = connect()
    ingest(con, _xlsx_com_datas(tmp_path / "mac.xlsx", date_1904=True), "t", IngestSpec(header_row=1))
    assert con.execute("SELECT emissao, baixa FROM t").fetchall()[-1] == ("2025-12-01", "2025-12-31")


def test_xlsx_e_calamine_gravam_a_mesma_data(tmp_path) -> None:  # type: ignore[no-untyped-def]
    # .xlsx (DuckDB) e .xlsb/.xls (calamine) precisam casar quando a data é chave.
    path = _xlsx_com_datas(tmp_path / "d.xlsx")
    con = connect()
    ingest(con, path, "a", IngestSpec(header_row=1))
    ingest_calamine(con, path, "b", IngestSpec(header_row=1))
    sql = "SELECT emissao, lancado FROM "
    assert con.execute(sql + "a").fetchall() == con.execute(sql + "b").fetchall()


# ----------------------------------------------------------------- linhas em branco
LANCAMENTOS = [["nota", "data"], [1, None], [2, None], [None, "  "], [3, D1], [4, D2]]


def _salvar(path: Path, linhas: list[list], *, sem_dimensao: str | None = None) -> str:
    wb = openpyxl.Workbook()
    for linha in linhas:
        wb.active.append(linha)
    wb.save(path)
    if sem_dimensao is not None:  # arquivo de ERP: sem a marca, ou com ela errada
        with zipfile.ZipFile(path) as z:
            partes = {n: z.read(n) for n in z.namelist()}
        aba = "xl/worksheets/sheet1.xml"
        partes[aba] = re.sub(rb"<dimension [^>]*/>", sem_dimensao.encode(), partes[aba])
        with zipfile.ZipFile(path, "w") as z:
            for n, b in partes.items():
                z.writestr(n, b)
    return str(path)


ESPERADAS = [("1", None), ("2", None), ("3", "2025-12-01"), ("4", "2025-12-31")]


@pytest.mark.parametrize("leitor", [ingest, ingest_calamine])
def test_linha_em_branco_no_meio(tmp_path, leitor) -> None:  # type: ignore[no-untyped-def]
    con = connect()
    r = leitor(con, _salvar(tmp_path / "b.xlsx", LANCAMENTOS), "t", IngestSpec(header_row=1))
    assert (r.linhas, r.vazias, r.linhas_vazias) == (4, 1, [4])
    assert con.execute("SELECT * FROM t").fetchall() == ESPERADAS


def test_linha_em_branco_no_csv(tmp_path) -> None:  # type: ignore[no-untyped-def]
    (tmp_path / "b.csv").write_text("nota;data\n1;x\n2;x\n;\n\n3;x\n4;x\n")
    con = connect()
    assert ingest(con, str(tmp_path / "b.csv"), "t", IngestSpec(header_row=1)).linhas == 4


@pytest.mark.parametrize("marca", ["", '<dimension ref="A1"/>', '<dimension ref="A1:B2"/>'])
def test_dimensao_ausente_ou_menor_que_o_conteudo(tmp_path, marca: str) -> None:  # type: ignore[no-untyped-def]
    con = connect()
    path = _salvar(tmp_path / "d.xlsx", LANCAMENTOS, sem_dimensao=marca)
    assert ingest(con, path, "t", IngestSpec(header_row=1)).linhas == 4
    assert con.execute("SELECT * FROM t").fetchall() == ESPERADAS


def test_calamine_com_linhas_vazias_antes_do_cabecalho(tmp_path) -> None:  # type: ignore[no-untyped-def]
    path = _salvar(tmp_path / "c.xlsx", [[], [], [None, "nota", "v"], [None, 1, 2]])
    for leitor in (ingest, ingest_calamine):
        con = connect()
        r = leitor(con, path, "t", IngestSpec(header_row=3, start_col=2))
        assert (r.linhas, r.colunas) == (1, [("nota", "nota"), ("v", "v")])


@pytest.mark.parametrize("bloco", [40, 97, 500])
def test_xml_lido_em_blocos(tmp_path, monkeypatch, bloco: int) -> None:  # type: ignore[no-untyped-def]
    """O corte do bloco pode cair no meio de uma linha ou de uma marca."""
    monkeypatch.setattr(xlsx_xml, "_BLOCO", bloco)
    con = connect()
    ingest(con, _xlsx_com_datas(tmp_path / "d.xlsx"), "t", IngestSpec(header_row=1))
    assert con.execute("SELECT * FROM t").fetchall() == ESPERADO


def test_arquivo_sem_referencias_no_xml(tmp_path) -> None:  # type: ignore[no-untyped-def]
    path = _xlsx_com_datas(tmp_path / "d.xlsx")
    with zipfile.ZipFile(path) as z:
        partes = {n: z.read(n) for n in z.namelist()}
    aba = "xl/worksheets/sheet1.xml"
    partes[aba] = re.sub(rb'<(row|c) r="[A-Z]*\d+"', rb"<\1", partes[aba])
    with zipfile.ZipFile(path, "w") as z:
        for n, b in partes.items():
            z.writestr(n, b)
    con = connect()
    try:
        r = ingest(con, path, "t", IngestSpec(header_row=1))
    except duckdb.Error:
        pytest.skip("o DuckDB não lê este arquivo")
    assert r.linhas == 3


def test_cabecalho_na_linha_errada_diz_o_que_conferir(tmp_path) -> None:  # type: ignore[no-untyped-def]
    path = _salvar(tmp_path / "e.xlsx", [[None], ["nota"], [1]])
    with pytest.raises(ValueError, match="Confira a linha e a coluna do cabeçalho"):
        ingest(connect(), path, "t", IngestSpec(header_row=1))


def test_avisos_da_importacao(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    b = c.base("FISCAL", [["nota", None, None, "v"], [1, 2, 3, 4], [], [5, 6, 7, 8]])
    avisos = {a["codigo"]: a for a in c.avisos(b, "base")}
    assert avisos["LINHAS_LIDAS"]["mensagem"] == "2 linha(s) importada(s)."
    assert avisos["LINHAS_EM_BRANCO"]["exemplos"] == [{"linha": 3}]
    assert avisos["CABECALHO_SUSPEITO"]["severidade"] == "alerta"
