"""Rodar só o estorno, só o cancelamento, ou os dois sem conciliar."""

from __future__ import annotations

import json
from typing import Any

import pytest
from cenario import Cenario

A = [["Doc", "Estorno c/", "Valor"], [90, 91, 5], [91, 90, -5], [92, None, 7], [93, 94, 1]]
B = [["NF", "Canc", "ICMS"], [1, "S", 10], [2, "N", 20], [3, "s ", 30]]


@pytest.fixture
def c(tmp_path, monkeypatch) -> Cenario:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    c = Cenario(tmp_path)
    c.base("CONTABIL", A)
    c.base("FISCAL", B)
    return c


def _estorno(c: Cenario) -> int:
    return int(c.configs.create_estorno(
        nome="e", coluna_a="estorno_c_", coluna_b="doc", coluna_soma="valor")["id"])


def _cancelamento(c: Cenario) -> int:
    return int(c.configs.create_cancelamento(nome="c", coluna_indicador="canc", valor_cancelado="S")["id"])


def _so_estorno(c: Cenario, **k: Any) -> int:
    return c.rodar({"nome": "e", "etapas": ["estorno"], "configEstornoId": _estorno(c), "baseContabilId": 1, **k})


def test_so_estorno(c: Cenario) -> None:
    job = _so_estorno(c)
    assert c.situacao(job) == {
        "A": [("01_Conciliado", "Conciliado_Estorno")] * 2 + [
            (None, None), ("04_Não Avaliado", "Documentos estornados")], "B": []}
    assert {a["codigo"] for a in c.avisos(job)} == {"ESTORNO_SEM_PAR"}


def test_so_cancelamento(c: Cenario) -> None:
    job = c.rodar({"nome": "c", "etapas": ["cancelamento"], "configCancelamentoId": _cancelamento(c), "baseFiscalId": 2})
    cancelada = ("04_Não Avaliado", "NF Cancelada")
    assert c.situacao(job) == {"A": [], "B": [cancelada, (None, None), cancelada]}


def test_estorno_e_cancelamento_sem_conciliar(c: Cenario) -> None:
    job = c.rodar({"nome": "ec", "etapas": ["cancelamento", "estorno"], "baseContabilId": 1, "baseFiscalId": 2,
                   "configEstornoId": _estorno(c), "configCancelamentoId": _cancelamento(c)})
    s = c.situacao(job)
    assert [x[1] for x in s["A"]] == ["Conciliado_Estorno"] * 2 + [None, "Documentos estornados"]
    assert [x[1] for x in s["B"]] == ["NF Cancelada", None, "NF Cancelada"]
    assert set(c.exportar(job, ["comparativo"])) == {"Base_A.xlsx", "Base_B.xlsx"}


def test_tres_etapas_igual_a_hoje(c: Cenario) -> None:
    k: dict[str, Any] = {
        "chaves": [(["doc"], ["nf"])], "valor": ("valor", "icms"),
        "estorno": {"coluna_a": "estorno_c_", "coluna_b": "doc", "coluna_soma": "valor"},
        "cancelamento": {"coluna_indicador": "canc", "valor_cancelado": "S"}}
    hoje, todas = c.conciliar(1, 2, **k), c.conciliar(
        1, 2, **k, etapas=["estorno", "cancelamento", "conciliacao"])
    assert c.linhas(hoje) == c.linhas(todas)
    # Etapa desmarcada não roda, mesmo com a configuração escolhida.
    sem = c.conciliar(1, 2, **k, etapas=["conciliacao"])
    assert {g for lado in c.situacao(sem).values() for _s, g in lado} == {"Não encontrado"}


@pytest.mark.parametrize("corpo,erro", [
    ({"etapas": ["estorno"], "baseContabilId": 1}, "Escolha a configuração de estorno."),
    ({"etapas": ["cancelamento"], "baseFiscalId": 2}, "Escolha a configuração de cancelamento."),
    ({"etapas": ["conciliacao"]}, "Escolha a configuração de conciliação."),
    ({"etapas": []}, "Escolha ao menos uma etapa."),
    ({"etapas": ["outra"]}, "Etapa desconhecida: outra."),
])
def test_etapa_sem_configuracao(c: Cenario, corpo: dict, erro: str) -> None:
    with pytest.raises(ValueError, match=erro):
        c.concil.create_job(corpo)


def test_etapa_sem_base(c: Cenario) -> None:
    with pytest.raises(ValueError, match="Escolha a base contábil."):
        c.concil.create_job({"etapas": ["estorno"], "configEstornoId": _estorno(c)})


def test_export_so_com_a_base_usada(c: Cenario) -> None:
    z = c.exportar(_so_estorno(c))
    assert list(z) == ["Base_A.xlsx"]
    cab, *linhas = z["Base_A.xlsx"]
    assert cab[-3:] == ["status", "chave", "grupo"]
    assert [x[-3:] for x in linhas][1:3] == [
        ["01_Conciliado", "Estorno c/", "Conciliado_Estorno"], ["NULL", "NULL", "NULL"]]
    assert [x[cab.index("Valor")] for x in linhas] == [5, -5, 7, 1]


def test_tela_recebe_etapas_colunas_e_busca(c: Cenario) -> None:
    job = _so_estorno(c)
    dados = c.concil.get_with_metrics(job)["job"]  # type: ignore[index]
    assert dados["etapas"] == ["estorno"]
    assert dados["bases"] == {"a": [{"id": 1, "nome": "CONTABIL 1", "periodo": None,
                                    "periodoChave": None}], "b": []}
    assert c.concil.list_jobs()["data"][0]["etapas"] == ["estorno"]
    r = c.concil.resultado(job, search="92", search_column="col:Doc")
    assert r["total"] == 1 and r["keys"] == []  # type: ignore[index]
    assert r["rowColumns"] == [{"id": "estorno_c_", "label": "Estorno c/"}, {"id": "doc", "label": "Doc"}]  # type: ignore[index]
    assert json.loads(r["data"][0]["a_values"]) == {"estorno_c_": None, "doc": "92", "valor": "7"}  # type: ignore[index]
    assert "__chaves__" not in [o["id"] for o in r["searchColumns"]]  # type: ignore[index]
    assert c.concil.resultado(job, status="__NULL__")["total"] == 1  # type: ignore[index]


def test_detalhes_dizem_as_regras_e_contam_notas(c: Cenario) -> None:
    job = _so_estorno(c)
    r: Any = c.concil.get_with_metrics(job)
    assert _nomes(r) == {"conciliacao": None, "estorno": "e", "cancelamento": None, "mapeamento": None}
    assert r["metrics"]["notas"] == {
        "situacao": {"dif": 0, "nao": 0, "nav": 1, "conc": 2},
        "grupo": {"a": {"Conciliado_Estorno": 2, "": 1, "Documentos estornados": 1}, "b": {}},
        "grupos": [{"situacao": "conc", "grupo": "Conciliado_Estorno", "notas": 2},
                   {"situacao": "nav", "grupo": "Documentos estornados", "notas": 1},
                   {"situacao": None, "grupo": "", "notas": 1}],
        "linhas": {"a": 4, "b": 0}}

    completa = c.conciliar(
        1, 2, chaves=[(["doc"], ["nf"])], valor=("valor", "icms"),
        estorno={"coluna_a": "estorno_c_", "coluna_b": "doc", "coluna_soma": "valor"},
        cancelamento={"coluna_indicador": "canc", "valor_cancelado": "S"},
        mapeamento=[{"coluna_contabil": "doc", "coluna_fiscal": "nf"}])
    r = c.concil.get_with_metrics(completa)
    assert _nomes(r) == {"conciliacao": "cfg", "estorno": "e", "cancelamento": "c", "mapeamento": "m"}
    assert r["metrics"]["notas"]["situacao"] == c.concil.notas(completa)["resumo"]["situacao"]  # type: ignore[index]

    # A regra pode ser excluída depois: a rodada continua abrindo, sem o nome dela.
    c.configs.delete_conciliacao(r["job"]["config_conciliacao_id"])
    r = c.concil.get_with_metrics(completa)
    assert _nomes(r)["conciliacao"] is None and r["job"]["config_conciliacao_id"] is not None


def test_grupos_contados_em_notas_somam_as_situacoes(c: Cenario) -> None:
    a = c.base("CONTABIL", [
        ["Doc", "Estorno c/", "Nota", "Valor"],
        [1, None, "1", 10], [2, None, "2", 5], [3, None, "2", 5],  # a nota 2 tem duas linhas
        [4, None, "3", 10.5], [5, None, "4", 100], [6, None, "5", 50], [7, None, "6", 7], [8, None, None, 3],
        [9, None, "8", "abc"], [90, 91, "10", 5], [91, 90, "10", -5], [93, 94, "11", 1]])
    b = c.base("FISCAL", [
        ["NF", "Canc", "ICMS"], ["1", "N", 10], ["2", "N", 10], ["3", "N", 10], ["4", "N", 50], ["5", "N", 100],
        ["7", "N", 9], ["9", "S", 8]])
    job = c.conciliar(
        a, b, chaves=[(["nota"], ["nf"])], valor=("valor", "icms"), limite=1,
        estorno={"coluna_a": "estorno_c_", "coluna_b": "doc", "coluna_soma": "valor"},
        cancelamento={"coluna_indicador": "canc", "valor_cancelado": "S"})
    notas = c.concil.get_with_metrics(job)["metrics"]["notas"]  # type: ignore[index]
    assert {(g["situacao"], g["grupo"]): g["notas"] for g in notas["grupos"]} == {
        ("dif", "Encontrado com diferença, BASE A MAIOR"): 1, ("dif", "Encontrado com diferença, BASE B MAIOR"): 1,
        ("dif", "Diferença Imaterial"): 1,
        ("nao", "Não encontrado"): 2, ("nao", "Sem chave"): 1,
        ("nav", "Documentos estornados"): 1, ("nav", "NF Cancelada"): 1, ("nav", "Valor ilegível"): 1,
        ("conc", "Conciliado"): 2, ("conc", "Conciliado_Estorno"): 2}
    assert notas["situacao"] == {
        s: sum(g["notas"] for g in notas["grupos"] if g["situacao"] == s) for s in ("dif", "nao", "nav", "conc")}
    # A tela do resultado não paga por isso: a resposta dela é a de antes.
    assert set(c.concil.notas(job)["resumo"]) == {"situacao", "grupo"}  # type: ignore[index]


def _nomes(r: Any) -> dict[str, Any]:
    return {k: r["job"][f"config_{k}_nome"] for k in ("conciliacao", "estorno", "cancelamento", "mapeamento")}


def test_sem_resultado_nao_ha_o_que_contar(c: Cenario) -> None:
    job = _so_estorno(c)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET status='RUNNING'")
    assert c.concil.get_with_metrics(job)["metrics"]["notas"] is None  # type: ignore[index]
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET status='FAILED'")
    with c.data.use() as con:
        con.execute(f"DROP TABLE conciliacao_result_{job}")
    assert c.concil.get_with_metrics(job)["metrics"]["notas"] is None  # type: ignore[index]


def test_abs_e_inverter_tambem_no_estorno_isolado(c: Cenario) -> None:
    _so_estorno(c)
    assert c.bases.coluna_valor(1)["coluna"] == "valor"
    c.concil.delete(1)
    assert c.concil.get_with_metrics(1) is None
