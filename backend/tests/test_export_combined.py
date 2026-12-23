"""Export robusto: ZIP Base_A/Base_B/Base_Comparativo (a principal entrega da v1)."""

from __future__ import annotations

import zipfile

import duckdb
import openpyxl

from altool.engine.conciliacao import KeyDef, conciliar_multichave
from altool.engine.export_combined import (
    ALL_SHEETS,
    MONEY_FMT,
    BaseSheetMeta,
    SheetColumn,
    export_zip,
    normalize_sheets,
)


def _setup():  # type: ignore[no-untyped-def]
    """Base A (conta, valor, data) × Base B (conta, valor, obs), chave = conta."""
    con = duckdb.connect()
    con.execute("CREATE TABLE base_a(conta VARCHAR, valor VARCHAR, data VARCHAR)")
    con.execute("CREATE TABLE base_b(conta VARCHAR, valor VARCHAR, obs VARCHAR)")
    con.executemany(
        "INSERT INTO base_a VALUES (?,?,?)",
        [("K1", "1000", "2025-01-15"), ("K2", "500", "")],
    )
    con.executemany(
        "INSERT INTO base_b VALUES (?,?,?)",
        [("K1", "1000", "ok"), ("K3", "300", "nota")],
    )
    conciliar_multichave(
        con, [KeyDef("CHAVE_1", ["conta"], ["conta"])],
        value_col_a="valor", value_col_b="valor",
    )
    meta_a = BaseSheetMeta(
        table="base_a",
        columns=[
            SheetColumn("conta", "Conta", False),
            SheetColumn("valor", "Valor", True),
            SheetColumn("data", "Data", False),
        ],
    )
    meta_b = BaseSheetMeta(
        table="base_b",
        columns=[
            SheetColumn("conta", "Conta", False),
            SheetColumn("valor", "Valor", True),
            SheetColumn("obs", "Obs", False),
        ],
    )
    return con, meta_a, meta_b


def _load(zip_path, name):  # type: ignore[no-untyped-def]
    with zipfile.ZipFile(zip_path) as zf:
        import io
        return openpyxl.load_workbook(io.BytesIO(zf.read(name)))


def test_zip_tem_tres_planilhas(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con, meta_a, meta_b = _setup()
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"])
    with zipfile.ZipFile(out) as zf:
        assert set(zf.namelist()) == {"Base_A.xlsx", "Base_B.xlsx", "Base_Comparativo.xlsx"}


def test_base_a_headers_e_colunas_finais(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con, meta_a, meta_b = _setup()
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"])
    ws = _load(out, "Base_A.xlsx")["Base_A"]
    headers = [c.value for c in ws[1]]
    # Colunas originais de A + CHAVE (com espaço) + status/chave/grupo (fiel à v1).
    assert headers == ["Conta", "Valor", "Data", "CHAVE 1", "status", "chave", "grupo"]
    # 2 linhas de A + header.
    assert ws.max_row == 3


def test_comparativo_empilha_a_sobre_b_com_colunas_de_a(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con, meta_a, meta_b = _setup()
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"])
    ws = _load(out, "Base_Comparativo.xlsx")["Resultado"]
    headers = [c.value for c in ws[1]]
    # Esquema = colunas da Base A (prioridade de A), não as de B.
    assert headers[:3] == ["Conta", "Valor", "Data"]

    conta_vals = [ws.cell(row=r, column=1).value for r in range(2, ws.max_row + 1)]
    # 2 linhas de A (K1, K2) empilhadas sobre 2 de B (K1, K3).
    assert conta_vals == ["K1", "K2", "K1", "K3"]

    # A coluna "Data" (só existe em A) fica NULL nas linhas de B.
    data_col = headers.index("Data") + 1
    data_vals = [ws.cell(row=r, column=data_col).value for r in range(2, ws.max_row + 1)]
    assert data_vals[0] == "15/01/2025"  # data ISO reformatada dd/mm/aaaa
    assert data_vals[1] == "NULL"        # A sem data (vazio) → NULL
    assert data_vals[2] == "NULL"        # linha de B não tem coluna Data


def test_comparativo_mapeia_b_por_par_de_colunas(tmp_path) -> None:  # type: ignore[no-untyped-def]
    """B com nomes de coluna diferentes de A é posicionada sob o esquema de A via mapping_pairs."""
    con = duckdb.connect()
    con.execute("CREATE TABLE base_a(cta_contabil VARCHAR, vlr VARCHAR)")
    con.execute("CREATE TABLE base_b(cta_fiscal VARCHAR, vlr VARCHAR)")
    con.executemany("INSERT INTO base_a VALUES (?,?)", [("K1", "1000")])
    con.executemany("INSERT INTO base_b VALUES (?,?)", [("K1", "1000")])
    # Chave por colunas de nomes distintos em cada lado.
    conciliar_multichave(
        con, [KeyDef("CHAVE_1", ["cta_contabil"], ["cta_fiscal"])],
        value_col_a="vlr", value_col_b="vlr",
    )
    meta_a = BaseSheetMeta("base_a", [SheetColumn("cta_contabil", "Conta", False),
                                      SheetColumn("vlr", "Valor", True)])
    meta_b = BaseSheetMeta("base_b", [SheetColumn("cta_fiscal", "Conta", False),
                                      SheetColumn("vlr", "Valor", True)])
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"],
               mapping_pairs=[("cta_contabil", "cta_fiscal")])
    ws = _load(out, "Base_Comparativo.xlsx")["Resultado"]
    # Linha de A (row 2) e linha de B (row 3) devem ambas ter "K1" na coluna Conta de A.
    assert ws.cell(row=2, column=1).value == "K1"  # A
    assert ws.cell(row=3, column=1).value == "K1"  # B mapeada em cta_contabil


def test_normalize_sheets() -> None:
    assert normalize_sheets(None) == list(ALL_SHEETS)
    assert normalize_sheets([]) == list(ALL_SHEETS)
    assert normalize_sheets(["comparativo"]) == ["comparativo"]
    # ordem canônica preservada + dedup + ignora inválidos.
    assert normalize_sheets(["comparativo", "base_a", "xxx", "base_a"]) == ["base_a", "comparativo"]
    # tudo inválido → todas (fallback seguro).
    assert normalize_sheets(["xxx"]) == list(ALL_SHEETS)


def test_export_apenas_comparativo(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con, meta_a, meta_b = _setup()
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"], sheets=["comparativo"])
    with zipfile.ZipFile(out) as zf:
        assert zf.namelist() == ["Base_Comparativo.xlsx"]


def test_export_selecao_parcial_base_b(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con, meta_a, meta_b = _setup()
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"],
               sheets=["comparativo", "base_b"])
    with zipfile.ZipFile(out) as zf:
        # ordem canônica: Base_B antes do Comparativo; Base_A ausente.
        assert zf.namelist() == ["Base_B.xlsx", "Base_Comparativo.xlsx"]


def test_coluna_monetaria_formatada_como_numero(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con, meta_a, meta_b = _setup()
    out = tmp_path / "conc.zip"
    export_zip(con, str(out), result_table="conciliacao_result",
               meta_a=meta_a, meta_b=meta_b, key_ids=["CHAVE_1"])
    ws = _load(out, "Base_Comparativo.xlsx")["Resultado"]
    headers = [c.value for c in ws[1]]
    vcol = headers.index("Valor") + 1
    cell = ws.cell(row=2, column=vcol)
    assert cell.number_format == MONEY_FMT
    assert isinstance(cell.value, (int, float))
    assert cell.value == 1000.0
