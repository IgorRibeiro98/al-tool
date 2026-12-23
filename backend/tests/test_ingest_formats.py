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

from altool.engine import texto, xlsx_xml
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


# ------------------------------------------------------------------------ texto
def _ler(tmp_path: Path, conteudo: bytes, linha: int = 1, col: int = 1) -> tuple[list[str], list[tuple]]:
    (tmp_path / "t.txt").write_bytes(conteudo)
    con = connect()
    lido = ingest(con, str(tmp_path / "t.txt"), "t", IngestSpec(header_row=linha, start_col=col))
    return [t for t, _ in lido.colunas], con.execute("SELECT * FROM t ORDER BY rowid").fetchall()


@pytest.mark.parametrize("codificacao", ["cp1252", "utf-8", "utf-8-sig", "utf-16"])
def test_txt_em_qualquer_codificacao(tmp_path, codificacao: str) -> None:  # type: ignore[no-untyped-def]
    texto = "Divisão;NF;V\r\nSÃO;0001;1.234,56\r\n"
    assert _ler(tmp_path, texto.encode(codificacao)) == (
        ["Divisão", "NF", "V"], [("SÃO", "0001", "1.234,56")])


def test_acento_so_no_fim_de_um_arquivo_grande(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """O bloco pode cortar um caractere ao meio, e o cp1252 pode aparecer só no fim."""
    monkeypatch.setattr(texto, "_BLOCO", 7)
    corpo = "N;Município\n" + "1;São José\n" * 500
    for cod in ("utf-8", "cp1252"):
        _, linhas = _ler(tmp_path, corpo.encode(cod))
        assert linhas == [("1", "São José")] * 500
    _, linhas = _ler(tmp_path, b"N;M\n" + b"1;x\n" * 50 + b"2;S\xe3o")
    assert linhas[-1] == ("2", "São")


def test_utf8_nao_copia(tmp_path) -> None:  # type: ignore[no-untyped-def]
    p = tmp_path / "a.txt"
    p.write_text("ção", encoding="utf-8")
    with texto.como_utf8(str(p)) as lido:
        assert lido == str(p)
    p.write_text("ção", encoding="cp1252")
    with texto.como_utf8(str(p)) as lido:
        assert Path(lido).read_text(encoding="utf-8") == "ção"
    assert not Path(lido).exists()


@pytest.mark.parametrize("sep", [";", "\t", "|", ","])
def test_separadores(tmp_path, sep: str) -> None:  # type: ignore[no-untyped-def]
    linhas = [["NF", "Nome", "V"], ["007", "x", "1.5"]]
    assert _ler(tmp_path, "\n".join(sep.join(x) for x in linhas).encode())[1] == [("007", "x", "1.5")]


def test_aspas(tmp_path) -> None:  # type: ignore[no-untyped-def]
    com = b'NF;D\n1;"a;b"\n2;"diz ""oi"""\n3;TUBO 1/2" PVC\n'
    assert _ler(tmp_path, com)[1] == [("1", "a;b"), ("2", 'diz "oi"'), ("3", 'TUBO 1/2" PVC')]
    # Aspas soltas são texto, e nenhuma linha é engolida, mesmo longe do começo.
    soltas = b"NF;D\n" + b"1;a\n" * 30000 + b'2;"ABC" LTDA\n3;"x\n4;y\n5;"z\n'
    linhas = _ler(tmp_path, soltas)[1]
    assert linhas[30000:] == [("2", '"ABC" LTDA'), ("3", '"x'), ("4", "y"), ("5", '"z')]


def test_cerquilha_nao_e_comentario(tmp_path) -> None:  # type: ignore[no-untyped-def]
    assert _ler(tmp_path, b"NF;D\n1;a\n#2;b\n3;c #d\n")[1] == [("1", "a"), ("#2", "b"), ("3", "c #d")]


def test_linha_com_colunas_a_mais(tmp_path) -> None:  # type: ignore[no-untyped-def]
    for antes in (1, 30000):
        with pytest.raises(ValueError, match=f"^A linha {antes + 3} tem mais colunas"):
            _ler(tmp_path, b"Titulo\nNF;V\n" + b"1;2\n" * antes + b"2;3;4\n", linha=2)
    with pytest.raises(ValueError, match="^A linha 3 tem mais colunas"):
        _ler(tmp_path, b"NF;V\n1;2\n" + b";".join([b"9"] * 60))
    # Separador sobrando no fim da linha não é uma coluna; faltando, a coluna fica vazia.
    assert _ler(tmp_path, b"NF;V\n1;2;\n3\n")[1] == [("1", "2"), ("3", None)]


@pytest.mark.parametrize("conteudo,erro", [
    (b"Relatorio de notas\nNF;V\n1;2\n", "identificar o separador de colunas"),
    (b"|0000|017|0|01012025|\n|C100|0|1|\n", "SPED"),
    (b"NF;V\n1;\x00\x01\n", "não é um texto"),
    (b"", "termina antes da linha 1"),
])
def test_texto_que_nao_e_tabela(tmp_path, conteudo: bytes, erro: str) -> None:  # type: ignore[no-untyped-def]
    with pytest.raises(ValueError, match=erro):
        _ler(tmp_path, conteudo)


def test_coluna_inicial_no_texto(tmp_path) -> None:  # type: ignore[no-untyped-def]
    assert _ler(tmp_path, b"x;NF;V\ny;1;2\n", col=2) == (["NF", "V"], [("1", "2")])


def test_pdf_recusado() -> None:
    with pytest.raises(ValueError, match="PDF não é aceito. Exporte o relatório em Excel ou TXT."):
        ingest(connect(), "/tmp/livro.PDF", "t", IngestSpec(header_row=1))
