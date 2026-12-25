"""Conciliação com mais de uma base por lado."""

from __future__ import annotations

from typing import Any

import pytest
from cenario import Cenario

CAB = ["Nota", "Valor"]
CHAVE = [(["nota"], ["nota"])]
VALOR = ("valor", "valor")


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    return Cenario(tmp_path)


def _tabelas(c: Cenario) -> set[str]:
    with c.data.use() as con:
        return {r[0] for r in con.execute("SELECT table_name FROM information_schema.tables").fetchall()}


def _tres(c: Cenario) -> tuple[int, int, int]:
    """A nota 7 está em janeiro na contábil e em março na fiscal."""
    return (c.base("CONTABIL", [CAB, [1, 10], [7, 70]], periodo="2025-01"),
            c.base("FISCAL", [CAB, [1, 10]], periodo="2025-01"),
            c.base("FISCAL", [["Valor", "Nota", "Obs"], [70, 7, "mar"], [5, 8, "mar"]], periodo="2025-03"))


def test_nota_de_janeiro_acha_a_de_marco(c: Cenario) -> None:
    a, jan, mar = _tres(c)
    for so_um in (jan, mar):
        s = c.situacao(c.conciliar(a, so_um, chaves=CHAVE, valor=VALOR))
        assert "03_Não Encontrado" in [x[0] for x in s["A"]]
    job = c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, mar])
    s = c.situacao(job)
    assert [x[0] for x in s["A"]] == ["01_Conciliado"] * 2
    assert [x[0] for x in s["B"]] == ["01_Conciliado", "01_Conciliado", "03_Não Encontrado"]


def test_estorno_entre_meses(c: Cenario) -> None:
    cab = ["Nota", "Valor", "Doc", "Est"]
    jan = c.base("CONTABIL", [cab, [1, 50, 900, 901]], periodo="2024-12")
    fev = c.base("CONTABIL", [cab, [1, -50, 901, None]], periodo="2025-01")
    b = c.base("FISCAL", [CAB, [9, 9]])
    job = c.conciliar(jan, b, chaves=CHAVE, valor=VALOR, basesContabeis=[jan, fev],
                      estorno={"coluna_a": "est", "coluna_b": "doc", "coluna_soma": "valor"})
    assert [x[1] for x in c.situacao(job)["A"]] == ["Conciliado_Estorno"] * 2
    assert "ESTORNO_ENTRE_ANOS" in {x["codigo"] for x in c.avisos(job)}


def test_etapa_isolada_com_varios_meses(c: Cenario) -> None:
    cab = ["NF", "Canc"]
    ids = [c.base("FISCAL", [cab, [i, "S"], [i + 10, "N"]]) for i in (1, 2)]
    regra = c.configs.create_cancelamento(nome="c", coluna_indicador="canc", valor_cancelado="S")
    job = c.rodar({"etapas": ["cancelamento"], "configCancelamentoId": regra["id"], "basesFiscais": ids})
    assert [x[1] for x in c.situacao(job)["B"]] == ["NF Cancelada", None] * 2


def test_mesma_base_duas_vezes_e_recusada(c: Cenario) -> None:
    a, jan, _mar = _tres(c)
    with pytest.raises(ValueError, match="duas vezes"):
        c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, jan])


def test_uma_base_por_lado_nao_cria_tabela(c: Cenario) -> None:
    a, jan, mar = _tres(c)
    job = c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesContabeis=[a], basesFiscais=[mar])
    assert not {t for t in _tabelas(c) if t.startswith("conciliacao_") and "result" not in t}
    assert len(c.situacao(job)["B"]) == 2


def test_excluir_job_apaga_as_tabelas(c: Cenario) -> None:
    a, jan, mar = _tres(c)
    antes = _tabelas(c)
    job = c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, mar])
    assert f"conciliacao_{job}_b" in _tabelas(c)
    c.concil.delete(job)
    assert _tabelas(c) == antes


def test_export_com_origem_e_periodo(c: Cenario) -> None:
    a, jan, mar = _tres(c)
    job = c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, mar])
    antes = c.exportar(job)
    cab, *linhas = antes["Base_B.xlsx"]
    assert cab[-6:-3] == ["Base de origem", "Período da base", "Chave_01"]
    i = cab.index("Período da base")
    assert [x[i - 1:i + 1] for x in linhas] == [["FISCAL 2", "2025-01"], ["FISCAL 3", "2025-03"], ["FISCAL 3", "2025-03"]]
    assert [x[cab.index("Obs")] for x in linhas] == ["NULL", "mar", "mar"]
    comp = antes["Base_Comparativo.xlsx"]
    assert sum(x[comp[0].index("Inverter")] for x in comp[1:]) == -5
    # Reimportar ou excluir uma das bases não altera o que já foi conciliado.
    c.bases.delete_base(mar)
    assert c.exportar(job) == antes


def test_comparativo_mostra_o_periodo_da_base_b_quando_a_tambem_tem_varias(c: Cenario) -> None:
    ids = {t: [c.base(t, [CAB, [i, i]], periodo=f"2025-0{i}") for i in (1, 2)] for t in ("CONTABIL", "FISCAL")}
    job = c.conciliar(ids["CONTABIL"][0], ids["FISCAL"][0], chaves=CHAVE, valor=VALOR,
                      basesContabeis=ids["CONTABIL"], basesFiscais=ids["FISCAL"])
    comp = c.exportar(job)["Base_Comparativo.xlsx"]
    assert [x[comp[0].index("Período da base")] for x in comp[1:]] == ["2025-01", "2025-02"] * 2


def test_tela_recebe_o_periodo_e_busca_na_origem(c: Cenario) -> None:
    a, jan, mar = _tres(c)
    job = c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, mar])
    linhas = c.concil.resultado(job)["data"]  # type: ignore[index]
    assert {(x["origem"], x["row_id"]): x.get("periodo") for x in linhas} == {
        ("A", 0): None, ("A", 1): None, ("B", 0): "2025-01", ("B", 1): "2025-03", ("B", 2): "2025-03"}
    r = c.concil.resultado(job, search="2025-03", search_column="col:Período da base")
    assert r["total"] == 2  # type: ignore[index]
    assert [b["periodo"] for b in c.concil.get_with_metrics(job)["job"]["bases"]["b"]] == ["2025-01", "2025-03"]  # type: ignore[index]


def test_coluna_da_chave_tem_de_existir_em_todas(c: Cenario) -> None:
    a, jan, _mar = _tres(c)
    sem = c.base("FISCAL", [["NF", "Valor"], [1, 1]])
    with pytest.raises(ValueError, match=r'A coluna "Nota" \(Chave_01\) não existe na base "FISCAL 4"'):
        c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, sem])


def test_avisos_ao_juntar(c: Cenario) -> None:
    cab = ["Nota", "Ano_Mes", "Valor"]
    a = c.base("CONTABIL", [cab, [1, "x", 1]])
    b1 = c.base("FISCAL", [cab, [1, "x", 1]], periodo="2025-01")
    b2 = c.base("FISCAL", [[*cab, "Obs"], [2, "x", 1, "o"]], periodo="2025-01")
    job = c.conciliar(a, b1, chaves=[(["nota", "ano_mes"], ["nota", "ano_mes"])], valor=VALOR, basesFiscais=[b1, b2])
    avisos: dict[str, dict[str, Any]] = {x["codigo"]: x for x in c.avisos(job)}
    assert avisos["PERIODO_REPETIDO"]["quantidade"] == 2
    assert avisos["COLUNA_FORA_DE_UMA_BASE"]["exemplos"] == [{"coluna": "Obs", "falta em": "FISCAL 2"}]
    assert "ano_mes" in avisos["CHAVE_COM_PERIODO"]["mensagem"]
    assert "ESTORNO_ENTRE_ANOS" not in avisos


def test_abs_e_inverter_em_todas_as_bases(c: Cenario) -> None:
    a, jan, mar = _tres(c)
    job = c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, mar])
    cab, *linhas = c.exportar(job)["Base_B.xlsx"]
    assert [x[cab.index("Inverter")] for x in linhas] == [-10, -70, -5]


def test_limpeza_apaga_as_tabelas_do_job(c: Cenario) -> None:
    from altool.services.maintenance import MaintenanceService
    a, jan, mar = _tres(c)
    c.conciliar(a, jan, chaves=CHAVE, valor=VALOR, basesFiscais=[jan, mar])
    MaintenanceService(c.store, c.data).cleanup()
    assert _tabelas(c) == set()
