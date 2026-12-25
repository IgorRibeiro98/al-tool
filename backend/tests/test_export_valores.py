"""Export: números, sinal da Base B, coluna chave, Comparativo e limite de linhas."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path
from typing import Any

import openpyxl
import pytest
from cenario import Cenario

from altool.engine import xlsx_escrita


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _col(linhas: list[list], titulo: str) -> list[Any]:
    i = linhas[0].index(titulo)
    return [x[i] for x in linhas[1:] if x != linhas[0]]


def _job(c: Cenario, a: list[list], b: list[list], **k: Any) -> int:
    """Base A: Nota/Valor/Texto. Base B: NF/ICMS/Obs."""
    ia = c.base("CONTABIL", [["Nota", "Valor", "Texto"], *a])
    ib = c.base("FISCAL", [["NF", "ICMS", "Obs"], *b])
    return c.conciliar(ia, ib, chaves=[(["nota"], ["nf"])], valor=("valor", "icms"), **k)


def test_valor_sai_como_numero(c: Cenario) -> None:
    z = c.exportar(_job(c, [["0001", "1.234,50", "x"], ["2", None, "y"]], [["1", "1.234,50", "z"]]))
    assert _col(z["Base_A.xlsx"], "Valor") == [1234.5, 0]
    assert _col(z["Base_A.xlsx"], "ABS") == [1234.5, 0]
    assert _col(z["Base_A.xlsx"], "Nota") == ["0001", "2"]  # documento continua texto


@pytest.mark.parametrize("inverter,esperado", [(False, [-100, 5]), (True, [100, -5])])
def test_original_e_inverter_da_base_b(c: Cenario, inverter: bool, esperado: list[float]) -> None:
    """O contador usa as duas: a original para mostrar ao cliente, a Inverter para zerar."""
    z = c.exportar(_job(c, [["1", 1, "x"]], [["1", 100, "z"], ["2", -5, "z"]], inverter=inverter))
    assert _col(z["Base_B.xlsx"], "ICMS") == [100, -5]
    assert _col(z["Base_Comparativo.xlsx"], "Valor") == [1, 100, -5]
    assert _col(z["Base_B.xlsx"], "Inverter") == esperado
    assert _col(z["Base_Comparativo.xlsx"], "Inverter") == [1, *esperado]
    assert _col(z["Base_B.xlsx"], "ABS") == [100, 5]


def test_inverter_sai_da_coluna_conciliada(c: Cenario) -> None:
    """A base já tinha outra coluna de valor: a Inverter dela não zeraria esta conciliação."""
    a = c.base("CONTABIL", [["Nota", "Valor", "Outro"], ["1", 10, 77]])
    b = c.base("FISCAL", [["Nota", "Valor", "Outro"], ["1", 10, 88]])
    c.bases.definir_coluna_valor(a, "outro")
    c.bases.definir_coluna_valor(b, "outro")
    z = c.exportar(c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor")))
    comp = z["Base_Comparativo.xlsx"]
    assert (_col(comp, "Valor"), _col(comp, "Inverter")) == ([10, 10], [10, -10])
    assert (_col(comp, "Outro"), _col(z["Base_B.xlsx"], "Inverter")) == ([77, 88], [-10])


def test_conciliacao_sem_a_coluna_inverter_ganha_uma(c: Cenario) -> None:
    """As feitas antes de o app criar ABS e Inverter; aqui a planilha tem uma Inverter própria."""
    a = c.base("CONTABIL", [["Nota", "Valor", "Inverter"], ["1", 10, "da planilha"]])
    b = c.base("FISCAL", [["Nota", "Valor"], ["1", 10]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))
    foto = json.loads(c.store.query_one(
        "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])
    for lado in ("base_a", "base_b"):
        foto[lado]["colunas"] = [x for x in foto[lado]["colunas"] if not x["derivada"]]
    with c.store.tx() as tx:
        tx.execute("UPDATE jobs_conciliacao SET fotografia=? WHERE id=?", (json.dumps(foto), job))
    z = c.exportar(job)
    assert _col(z["Base_Comparativo.xlsx"], "Inverter (AL-Tool)") == [10, -10]
    assert _col(z["Base_A.xlsx"], "Inverter") == ["da planilha"]
    assert _col(z["Base_B.xlsx"], "Inverter") == [-10]


@pytest.mark.parametrize("inverter", [False, True])
def test_soma_do_comparativo_e_a_diferenca(c: Cenario, inverter: bool) -> None:
    s = -1 if inverter else 1
    job = _job(c, [["1", "10,30", "x"], ["1", 5, "x"], ["2", 7, "x"], ["3", 9, "x"]],
               [["1", 15.3 * s, "z"], ["2", 4 * s, "z"], ["8", 2 * s, "z"]], inverter=inverter)
    comp = c.exportar(job)["Base_Comparativo.xlsx"]
    valores, status = _col(comp, "Inverter"), _col(comp, "status")
    assert sum(v for v, t in zip(valores, status) if t == "01_Conciliado") == pytest.approx(0)
    assert sum(v for v, t in zip(valores, status) if t.startswith("02_")) == pytest.approx(3)


def test_ilegivel_mantem_o_texto(c: Cenario) -> None:
    z = c.exportar(_job(c, [["1", "abc", "x"], ["2", 3, "x"]], [["1", "N/D", "z"]]))
    assert _col(z["Base_A.xlsx"], "Valor") == ["abc", 3]
    for coluna in ("Valor", "Inverter"):
        assert _col(z["Base_Comparativo.xlsx"], coluna) == ["abc", 3, "N/D"]


def test_comparativo_sem_mapeamento_traz_valor_e_chaves(c: Cenario) -> None:
    comp = c.exportar(_job(c, [["1", 10, "x"]], [["1", -8, "z"]]))["Base_Comparativo.xlsx"]
    assert _col(comp, "Nota") == ["1", "1"]
    assert _col(comp, "Valor") == [10, -8]
    assert _col(comp, "ABS") == [10, 8]
    assert _col(comp, "Inverter") == [10, 8]
    assert _col(comp, "Texto") == ["x", "NULL"]


def test_mapeamento_do_usuario_acrescenta(c: Cenario) -> None:
    job = _job(c, [["1", 10, "x"]], [["1", 10, "z"]], mapeamento=[
        {"coluna_contabil": "texto", "coluna_fiscal": "obs"},
        {"coluna_contabil": "valor", "coluna_fiscal": "obs"}])  # a de valor é sempre a conciliada
    comp = c.exportar(job)["Base_Comparativo.xlsx"]
    assert (_col(comp, "Texto"), _col(comp, "Valor")) == (["x", "z"], [10, 10])


def test_coluna_chave(c: Cenario) -> None:
    a = c.base("CONTABIL", [["Nota", "Valor", "Doc", "Est"], ["1", 10, 90, None], ["5", 3, 91, 92],
                            ["5", -3, 92, 91], ["7", 1, 93, None], [None, 1, 94, None]])
    b = c.base("FISCAL", [["Nota", "Valor", "Canc"], ["1", 10, "N"], ["1", 10, "S"]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"),
                      estorno={"coluna_a": "est", "coluna_b": "doc", "coluna_soma": "valor"},
                      cancelamento={"coluna_indicador": "canc", "valor_cancelado": "S"})
    z = c.exportar(job)
    assert _col(z["Base_A.xlsx"], "chave") == ["Chave_01", "Estorno c/", "Estorno c/", "NULL", "NULL"]
    assert _col(z["Base_B.xlsx"], "chave") == ["Chave_01", "NULL"]
    assert _col(z["Base_A.xlsx"], "Chave_01") == ["1", "5", "5", "7", "NULL"]


def test_texto_nao_vira_formula_nem_link(c: Cenario) -> None:
    textos = ["=1+1", "http://exemplo.test", "a & b <c>"]
    z = c.exportar(_job(c, [[str(i), 1, t] for i, t in enumerate(textos)], [["1", 1, "z"]]))
    assert _col(z["Base_A.xlsx"], "Texto") == textos


def test_continua_em_outra_aba(c: Cenario, monkeypatch, tmp_path: Path) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(xlsx_escrita, "MAX_LINHAS_ABA", 3)
    job = _job(c, [[str(i), i, "x"] for i in range(5)], [[str(i), i, "z"] for i in range(2)])
    c.exportar(job)
    with zipfile.ZipFile(c.concil.download_info(job)["path"]) as zf:
        wb = openpyxl.load_workbook(io.BytesIO(zf.read("Base_Comparativo.xlsx")))
    assert wb.sheetnames == ["Resultado", "Resultado (2)", "Resultado (3)"]
    abas = [[[x.value for x in r] for r in ws.iter_rows()] for ws in wb]
    assert all(a[0] == abas[0][0] for a in abas)
    assert [len(a) - 1 for a in abas] == [3, 3, 1]
    assert [r[0] for a in abas for r in a[1:]] == ["0", "1", "2", "3", "4", "0", "1"]
    assert [a[1][0] for a in abas] == ["0", "3", "1"]


def test_cores_de_cada_base(c: Cenario) -> None:
    job = _job(c, [["1", 1, "x"]], [["1", 1, "z"]])
    c.exportar(job)
    with zipfile.ZipFile(c.concil.download_info(job)["path"]) as zf:
        ws = openpyxl.load_workbook(io.BytesIO(zf.read("Base_Comparativo.xlsx")))["Resultado"]
    assert ws.cell(1, 1).fill.fgColor.rgb == "FF3C78D8"
    assert ws.cell(2, 2).fill.fgColor.rgb == "FFE8F0FE"
    assert ws.cell(2, 2).number_format == ws.cell(3, 2).number_format == "#,##0.00"
