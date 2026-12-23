"""Comparador com a conciliação do contador."""

from __future__ import annotations

from pathlib import Path

import openpyxl
import pytest

from altool.tools.gabarito import comparar, ler_aceitas, main, rodar_caso


def _l(id_: str, status: str, grupo: str | None = None, lado: str = "A", valor: float = 10) -> dict:
    return {"lado": lado, "id": id_, "status": status, "grupo": grupo, "valor": valor}


def test_comparar_conta_iguais_e_divergentes() -> None:
    contador = [_l("1", "01_Conciliado"), _l("2", "04_Não avaliado "), _l("3", "01_Conciliado")]
    app = [_l("1", "01_Conciliado"), _l("2", "04_Não Avaliado"), _l("3", "03_Não Encontrado", valor=5)]
    c = comparar(contador, app)
    assert (c.total, c.iguais, c.valor_total, c.valor_igual) == (3, 2, 25, 20)
    assert c.matriz[("01_Conciliado", "03_Não Encontrado")] == 1
    assert [d["id"] for d in c.divergencias] == ["3"]


def test_grupo_do_contador_vale_como_prefixo() -> None:
    dif = "02_Encontrado c/Diferença"
    app = [_l("1", dif, "Encontrado com diferença, BASE A MAIOR"), _l("2", dif, "Diferença Imaterial")]
    c = comparar([_l("1", dif, "Encontrado com diferença"), _l("2", dif, "Encontrado com diferença")], app)
    assert [d["id"] for d in c.divergencias] == ["2"]


def test_id_repetido_para_com_erro() -> None:
    with pytest.raises(ValueError, match="id repetido"):
        comparar([_l("1", "x"), _l("1", "x")], [])


def test_linha_so_de_um_lado_e_divergencia() -> None:
    c = comparar([_l("1", "01_Conciliado")], [_l("1", "01_Conciliado", lado="B")])
    assert c.iguais == 0
    assert {(d["contador"], d["app"]) for d in c.divergencias} == {
        ("01_Conciliado", "(ausente)"), ("(ausente)", "01_Conciliado")}


def _caso(pasta: Path) -> None:
    def salvar(nome: str, linhas: list[list]) -> None:
        wb = openpyxl.Workbook()
        wb.active.title = "Dados"
        for linha in linhas:
            wb.active.append(linha)
        wb.save(pasta / nome)

    salvar("a.xlsx", [["Id", "Nota", "Valor"], [1, 7, 10], [2, 8, 20]])
    salvar("b.xlsx", [["Id", "NF", "ICMS"], [1, 7, 10], [2, 9, 30]])
    salvar("c.xlsx", [
        ["Id", "Fonte", "Status", "Grupo"],
        [1, "Razão", "01_Conciliado", "Conciliado"], [2, "Razão", "03_Não Encontrado", "x"],
        [1, "Fiscal", "01_Conciliado", "Conciliado"], [2, "Fiscal", "01_Conciliado", "x"],
    ])
    (pasta / "caso.toml").write_text(
        '[base_a]\narquivo="a.xlsx"\n[base_b]\narquivo="b.xlsx"\n'
        '[conciliacao]\nvalor_a="Valor"\nvalor_b="ICMS"\nlimite=1.0\n'
        '[[chave]]\na=["Nota"]\nb=["NF"]\n'
        '[gabarito]\narquivo="c.xlsx"\naba_a="Dados"\naba_b="Dados"\nid="Id"\nstatus="Status"\n'
        'grupo="Grupo"\nfonte="Fonte"\nfonte_a="Razão"\nfonte_b="Fiscal"\n',
        encoding="utf-8")


def test_rodar_caso_pelo_fluxo_do_app(tmp_path: Path) -> None:
    _caso(tmp_path)
    c = rodar_caso(tmp_path)
    assert (c.total, c.iguais) == (4, 3)
    assert (c.divergencias[0]["lado"], c.divergencias[0]["id"]) == ("B", "2")
    assert not list(tmp_path.glob(".trabalho_*"))


def test_divergencia_aceita_nao_reprova(tmp_path: Path) -> None:
    _caso(tmp_path)
    assert main([str(tmp_path)]) == 1
    (tmp_path / "aceitas.csv").write_text("lado,id,motivo\nB,2,ajuste manual\n", encoding="utf-8")
    assert ler_aceitas(tmp_path) == {("B", "2"): "ajuste manual"}
    assert main([str(tmp_path)]) == 0
    assert (tmp_path / "divergencias.xlsx").exists()
