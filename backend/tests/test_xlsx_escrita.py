"""O gravador próprio produz o mesmo que o xlsxwriter, célula a célula."""

from __future__ import annotations

from pathlib import Path

import duckdb
import openpyxl
import pytest
import xlsxwriter

from altool.engine import xlsx_escrita
from altool.engine.ingest import IngestSpec, ingest
from altool.engine.xlsx_escrita import Bloco, Celula, gravar_xlsx

TEXTOS = [
    "Divisão São João", "A & B <c> \"d\" 'e'", "=1+1", "http://x.y/?a=1&b=2", "linha 1\nlinha 2",
    "  espaços  ", "\nquebra na ponta", "", "00123", "a\tb", "volta\rcarro", "controle\x01\x1f", "_x0041_ literal",
    "&amp; já escapado", "😀 emoji", "x" * 32_767, "NULL", "1.234,56", "]]>",
]
NUMEROS = [0.0, -0.5, 1234.56, 1e-7, 1e15, 123456789.12, -99999999.99, 0.1 + 0.2, 1 / 3]


def _con(textos: list[str], numeros: list[float]) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute("CREATE TABLE t(tx VARCHAR, nu DOUBLE, il VARCHAR)")
    for i, x in enumerate(textos):
        con.execute("INSERT INTO t VALUES (?,?,?)",
                    [x, numeros[i % len(numeros)], "ilegível" if i % 3 == 0 else None])
    return con


def _celulas(caminho: Path) -> dict[str, list[list[tuple]]]:
    wb = openpyxl.load_workbook(caminho)
    return {ws.title: [[(c.value, c.data_type, c.number_format, c.fill.fgColor.rgb, c.font.b,
                         c.font.color.rgb if c.font.b else None, c.alignment.horizontal,
                         c.alignment.vertical) for c in linha] for linha in ws.iter_rows()]
            for ws in wb}


def _referencia(caminho: Path, titulos: list[str], linhas: list[tuple], cores: list[str]) -> None:
    wb = xlsxwriter.Workbook(str(caminho), {"constant_memory": True})  # como o app usava
    ws = wb.add_worksheet("Aba & 1")
    cab = wb.add_format({"bold": True, "font_color": "#FFFFFF", "bg_color": "#3C78D8",
                         "align": "center", "valign": "vcenter"})
    for i, t in enumerate(titulos):
        ws.write_string(0, i, t, cab)
    for n, (linha, cor) in enumerate(zip(linhas, cores), 1):
        texto = wb.add_format({"bg_color": cor})
        valor = wb.add_format({"bg_color": cor, "num_format": "#,##0.00"})
        for i, v in enumerate(linha):
            if isinstance(v, float):
                ws.write_number(n, i, v, valor)
            else:
                ws.write_string(n, i, v, texto) if v else ws.write_blank(n, i, None, texto)
    wb.close()


def test_mesmo_conteudo_do_xlsxwriter(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con = _con(TEXTOS, NUMEROS)
    celulas = [Celula('b."tx"'), Celula('b."nu"', True), Celula('b."nu"', True, 'b."il"')]
    titulos = ["Descrição <1>", "Valor", "Valor\n& texto"]
    n = gravar_xlsx(con, str(tmp_path / "a.xlsx"), aba="Aba & 1", titulos=titulos,
                    cor_cabecalho="#3C78D8", blocos=[Bloco("t", celulas, "#E8F0FE"), Bloco("t", celulas, "#FFFFFF")])
    linhas = [(t, nu, il or nu) for t, nu, il in con.execute("SELECT * FROM t ORDER BY rowid").fetchall()]
    assert n == 2 * len(TEXTOS)
    _referencia(tmp_path / "b.xlsx", titulos, linhas * 2, ["#E8F0FE"] * len(linhas) + ["#FFFFFF"] * len(linhas))
    novo, ref = _celulas(tmp_path / "a.xlsx"), _celulas(tmp_path / "b.xlsx")
    assert list(novo) == list(ref)
    for ln, lr in zip(novo["Aba & 1"], ref["Aba & 1"], strict=True):
        for cn, cr in zip(ln, lr, strict=True):
            # Texto vazio: o xlsxwriter grava uma célula em branco com a mesma cor.
            # E arredonda na 16ª casa, onde o app grava o número exato.
            assert cn[0] == cr[0] or not (cn[0] or cr[0]) or cn[0] == pytest.approx(cr[0], rel=1e-15)
            if cn[0]:
                assert cn[1:] == cr[1:]
            else:
                assert cn[3] == cr[3]


def test_o_proprio_app_le_de_volta(tmp_path) -> None:  # type: ignore[no-untyped-def]
    con = _con(["São & Cia", "00123"], [1234.5])
    gravar_xlsx(con, str(tmp_path / "a.xlsx"), aba="x", titulos=["T", "V"], cor_cabecalho="#000000",
                blocos=[Bloco("t", [Celula('b."tx"'), Celula('b."nu"', True)], "#FFFFFF")])
    leitura = duckdb.connect()
    leitura.execute("LOAD excel")
    ingest(leitura, str(tmp_path / "a.xlsx"), "l", IngestSpec(header_row=1))
    assert leitura.execute("SELECT * FROM l").fetchall() == [("São & Cia", "1234.5"), ("00123", "1234.5")]


@pytest.mark.parametrize("excluir", [False, True])
def test_ordem_lotes_e_abas(tmp_path, monkeypatch, excluir: bool) -> None:  # type: ignore[no-untyped-def]
    """Lote, bloco e aba terminam em lugares diferentes; e com buracos no rowid."""
    monkeypatch.setattr(xlsx_escrita, "MAX_LINHAS_ABA", 25)
    monkeypatch.setattr(xlsx_escrita, "_CELULAS_POR_LOTE", 7)
    con = _con([str(i) for i in range(40)], [1.0])
    if excluir:
        con.execute("DELETE FROM t WHERE tx IN ('0', '13', '14')")
    esperado = [r[0] for r in con.execute("SELECT tx FROM t ORDER BY rowid").fetchall()] * 2
    bloco = Bloco("t", [Celula('b."tx"')], "#FFFFFF")
    gravar_xlsx(con, str(tmp_path / "a.xlsx"), aba="R", titulos=["T"], cor_cabecalho="#000000", blocos=[bloco, bloco])
    abas = openpyxl.load_workbook(tmp_path / "a.xlsx")
    assert abas.sheetnames == ["R", "R (2)", "R (3)", "R (4)"][: -(-len(esperado) // 25)]
    lido = []
    for ws in abas:
        [cab, *linhas] = ws.iter_rows(values_only=True)
        assert cab == ("T",) and len(linhas) <= 25
        lido += [x[0] for x in linhas]
    assert lido == esperado


def test_sem_linhas(tmp_path) -> None:  # type: ignore[no-untyped-def]
    gravar_xlsx(_con([], NUMEROS), str(tmp_path / "a.xlsx"), aba="R", titulos=["T"], cor_cabecalho="#000000",
                blocos=[Bloco("t", [Celula('b."tx"')], "#FFFFFF")])
    assert list(openpyxl.load_workbook(tmp_path / "a.xlsx")["R"].values) == [("T",)]
