"""A sugestão de regra pela API: pedir, acompanhar e cancelar."""

from __future__ import annotations

import json
from pathlib import Path
from time import monotonic, sleep
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient
from passos import PRAZO

from altool.api.app import create_app

ROTA = "/api/sugestao-de-regra"
FORMATO = {"error": "O pedido da busca veio em um formato que não é aceito."}
_SOLTO = "\ud800"  # metade de um par substituto: não é texto Unicode


def _enviar(api: TestClient, rota: str, corpo: Any) -> Any:
    # Com `json=`, o cliente não consegue codificar o `_SOLTO`.
    return api.post(rota, content=json.dumps(corpo),
                    headers={"content-type": "application/json"})


@pytest.fixture
def c(tmp_path: Path) -> Cenario:
    return Cenario(tmp_path)


@pytest.fixture
def api(c: Cenario) -> TestClient:
    return TestClient(create_app(c.store, c.data))


@pytest.fixture
def bases(c: Cenario) -> tuple[int, int]:
    notas, valores = [str(1000 + i) for i in range(120)], [7 * i + 5.25 for i in range(120)]
    a, b = (c.base(tipo, [["Nota", valor], *zip(notas, valores, strict=True)], periodo="01/2030")
            for tipo, valor in (("CONTABIL", "Montante"), ("FISCAL", "ICMS ST")))
    return a, b


def _fim(api: TestClient, busca: str) -> dict[str, Any]:
    prazo = monotonic() + PRAZO
    while (r := api.get(f"{ROTA}/{busca}").json())["estado"] in ("esperando", "procurando"):
        assert monotonic() < prazo, r
        sleep(0.01)
    return r  # type: ignore[no-any-return]


def test_pedir_e_acompanhar(api: TestClient, bases: tuple[int, int]) -> None:
    a, b = bases
    r = api.post(ROTA, json={"a": [a], "b": [b]})
    assert r.status_code == 202 and list(r.json()) == ["id"]
    fim = _fim(api, r.json()["id"])
    assert (fim["estado"], fim["etapa"], fim["erro"]) == ("pronta", None, None)
    assert fim["proposta"]["bases"]["a"]["id"] == a
    valor = fim["proposta"]["valor"]
    assert (valor["clara"], valor["naChave"], valor["opcoes"][0]["batem"]) == (True, False, 120)


def test_com_a_chave_e_o_valor_escolhidos(api: TestClient, bases: tuple[int, int]) -> None:
    a, b = bases
    pedido = {"a": [a], "b": [b], "chave": [["nota", "nota"]], "valor": ["montante", "icms_st"]}
    fim = _fim(api, api.post(ROTA, json=pedido).json()["id"])
    assert [x["principal"] for x in fim["proposta"]["chave"]] == [True]
    com_valor = {**pedido, "chave": [["nota", "nota"], ["montante", "icms_st"]], "valor": None}
    fim = _fim(api, api.post(ROTA, json=com_valor).json()["id"])
    assert fim["proposta"]["valor"] == {"clara": False, "naChave": True, "opcoes": []}
    fim = _fim(api, api.post(ROTA, json={**pedido, "chave": [["x", "nota"]]}).json()["id"])
    assert (fim["estado"], fim["erro"], fim["codigo"]) == (
        "falhou", "Uma das colunas escolhidas não está mais na base. Procure de novo.",
        "COLUNA_SUMIU")


def test_sem_base_lida_num_lado(c: Cenario, api: TestClient, bases: tuple[int, int]) -> None:
    [nova] = c.bases.create_bases([{"tipo": "FISCAL", "nome": "Livro", "subtype": "x",
                                    "arquivo_caminho": str(c.tmp / "base_1.xlsx")}])
    for b in ([], [nova["id"]], [999]):
        r = api.post(ROTA, json={"a": [bases[0]], "b": b})
        assert (r.status_code, r.json()) == (
            400, {"error": "Escolha uma base já lida de cada lado."})


@pytest.mark.parametrize("corpo", [
    None, [], {}, {"a": [1]}, {"a": 1, "b": [2]}, {"a": ["1"], "b": [2]}, {"a": [True], "b": [2]},
    {"a": [2**63], "b": [2]}, {"a": [1] * 1001, "b": [2]},
    {"a": [1], "b": [2], "chave": "nota"}, {"a": [1], "b": [2], "chave": [["nota"]]},
    {"a": [1], "b": [2], "chave": [["nota", 1]]}, {"a": [1], "b": [2], "valor": ["x", "y", "z"]},
    {"a": [1], "b": [2], "chave": [["nota", _SOLTO]]},
    {"a": [1], "b": [2], "valor": [_SOLTO, "nota"]},
])
def test_formato_que_nao_e_aceito(api: TestClient, corpo: Any) -> None:
    r = _enviar(api, ROTA, corpo)
    assert (r.status_code, r.json()) == (400, FORMATO)


def test_so_a_ultima_fica(api: TestClient, bases: tuple[int, int]) -> None:
    pedido = {"a": [bases[0]], "b": [bases[1]]}
    antiga, nova = (api.post(ROTA, json=pedido).json()["id"] for _ in range(2))
    r = api.get(f"{ROTA}/{antiga}")
    assert (r.status_code, r.json()) == (404, {"error": "Essa busca já não existe."})
    assert api.delete(f"{ROTA}/{antiga}").status_code == 204
    assert _fim(api, nova)["estado"] == "pronta"


def test_cancelar(c: Cenario, api: TestClient, bases: tuple[int, int]) -> None:
    with c.store.tx() as con:  # sem o worker, a busca fica na espera
        con.execute("INSERT INTO ingest_jobs (base_id, status) VALUES (1, 'PENDING')")
    busca = api.post(ROTA, json={"a": [bases[0]], "b": [bases[1]]}).json()["id"]
    for alvo in (busca, busca, "nenhuma"):
        r = api.delete(f"{ROTA}/{alvo}")
        assert (r.status_code, r.content) == (204, b"")
    assert api.get(f"{ROTA}/{busca}").json() == {
        "estado": "cancelada", "etapa": None, "proposta": None, "erro": None, "codigo": None}


def _regra(a: int, b: int) -> dict[str, Any]:
    return {"nome": "Regra", "bases": {"a": {"id": a, "leituras": 1}, "b": {"id": b, "leituras": 1}},
            "chave": [["nota", "nota"]],
            "valor": {"a": "montante", "b": "icms_st", "inverter": False}}


def test_salvar(api: TestClient, bases: tuple[int, int]) -> None:
    r = api.post(f"{ROTA}/salvar", json=_regra(*bases))
    assert (r.status_code, r.json()) == (
        201, {"conciliacao": 1, "estorno": None, "cancelamento": None})
    [regra] = api.get("/api/configs/conciliacao").json()
    assert (regra["nome"], regra["limite_diferenca_imaterial"]) == ("Regra", 1.0)


def test_salvar_base_mudada_ou_coluna_que_nao_ha(
    api: TestClient, bases: tuple[int, int]
) -> None:
    corpo = _regra(*bases)
    r = api.post(f"{ROTA}/salvar", json={**corpo, "chave": [["x", "nota"]]})
    assert (r.status_code, r.json()) == (400, {
        "error": "Uma das colunas escolhidas não está mais na base. Procure de novo.",
        "codigo": "COLUNA_SUMIU"})
    corpo["bases"]["a"]["leituras"] = 0
    r = api.post(f"{ROTA}/salvar", json=corpo)
    assert (r.status_code, r.json()) == (409, {
        "error": "Uma das bases mudou depois da busca. Procure de novo.", "codigo": "BASE_MUDOU"})
    assert api.get("/api/configs/conciliacao").json() == []


@pytest.mark.parametrize("troca", [
    {"nome": None}, {"nome": 1}, {"bases": None}, {"bases": {"a": {"id": 1, "leituras": 1}}},
    {"bases": {"a": {"id": 1}, "b": {"id": 2, "leituras": 1}}},
    {"bases": {"a": {"id": 1, "leituras": "1"}, "b": {"id": 2, "leituras": 1}}},
    {"bases": {"a": {"id": 2**63, "leituras": 1}, "b": {"id": 2, "leituras": 1}}},
    {"chave": None}, {"chave": [["nota"]]}, {"chave": [["nota", 1]]}, {"valor": None},
    {"valor": {"a": "montante", "b": "icms_st"}},
    {"valor": {"a": 1, "b": "icms_st", "inverter": False}},
    {"valor": {"a": "montante", "b": "icms_st", "inverter": "não"}},
    {"estorno": {"estornoC": "a", "documento": "b"}}, {"estorno": "a"},
    {"cancelamento": {"coluna": "a", "cancelado": 1}},
    {"nome": _SOLTO}, {"chave": [[_SOLTO, "nota"]]},
    {"valor": {"a": "montante", "b": _SOLTO, "inverter": False}},
    {"estorno": {"estornoC": "a", "documento": "b", "soma": _SOLTO}},
    {"cancelamento": {"coluna": "nota", "cancelado": _SOLTO}},
])
def test_salvar_em_formato_que_nao_e_aceito(api: TestClient, troca: dict[str, Any]) -> None:
    for corpo in ({**_regra(1, 2), **troca}, None, []):
        r = _enviar(api, f"{ROTA}/salvar", corpo)
        assert (r.status_code, r.json()) == (
            400, {"error": "O pedido para salvar veio em um formato que não é aceito."})
