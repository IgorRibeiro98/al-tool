"""Ingestão multi-formato: csv/txt (read_csv) e o code path do calamine (xlsb/xlsx).

O calamine é testado via sample.xlsx — é o MESMO code path usado para .xlsb (calamine lê
ambos), então cobre a ingestão de xlsb sem precisar de um arquivo .xlsb.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

import xlsxwriter

from altool.engine.db import connect
from altool.engine.sql_valores import valor_sql
from altool.engine.ingest import (
    IngestSpec,
    ingest,
    ingest_calamine,
    ingest_csv,
)

FX = Path(__file__).resolve().parent / "fixtures"
COLS = ["empresa", "nota_fiscal", "valor_cont_bil"]


def test_ingest_csv() -> None:
    con = connect()
    n = ingest_csv(con, str(FX / "sample.csv"), "t", IngestSpec(header_row=1, start_col=1))
    assert n == 3
    assert [c[0] for c in con.execute("SELECT * FROM t LIMIT 0").description] == COLS
    # valor com vírgula decimal preservado como texto e normalizável.
    assert con.execute('SELECT valor_cont_bil FROM t LIMIT 1').fetchone()[0] == "1000,50"
    total = con.execute(f'SELECT round(sum({valor_sql('valor_cont_bil')}),2) FROM t').fetchone()[0]
    assert total == 2250.49  # 1000.50 + 250.00 + 999.99


def test_ingest_calamine_xlsb_codepath() -> None:
    # sample.xlsx: header na linha 3, col inicial A — mesmo caminho que .xlsb usa.
    con = connect()
    n = ingest_calamine(con, str(FX / "sample.xlsx"), "t", IngestSpec(header_row=3, start_col=1))
    assert n == 3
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
