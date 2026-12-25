"""Os nomes das colunas pela API: conferir, com as sugestões, confirmar e remover."""

from __future__ import annotations

import json
from threading import Event, Thread
from typing import Any

import pytest
from fastapi.testclient import TestClient
from meses import Meses
from passos import PRAZO

from altool.api.app import create_app
from altool.services import colunas_valor
from altool.services import conciliacoes as servico_de_conciliacoes

CONFERIR = "/api/conciliacoes/nomes/conferir"
CONFIRMAR = "/api/conciliacoes/nomes"


@pytest.fixture
def m(tmp_path) -> Meses:  # type: ignore[no-untyped-def]
    return Meses(tmp_path)


@pytest.fixture
def api(m: Meses) -> TestClient:
    return TestClient(create_app(m.store, m.data))


def _colunas(resposta: dict[str, Any], base: int) -> list[dict[str, Any]]:
    return next((b["colunas"] for b in resposta["bases"] if b["baseId"] == base), [])


def _da_base(api: TestClient, m: Meses, base: int) -> list[dict[str, Any]]:
    r = api.post(CONFERIR, json=m.corpo(m.a2, m.b2))
    assert r.status_code == 200, r.text
    return _colunas(r.json(), base)


def _certas(base: int, certas: dict[str, str]) -> list[dict[str, Any]]:
    return [{"baseId": base, "coluna": coluna, "usar": usar} for coluna, usar in certas.items()]


def _mostrado(m: Meses) -> dict[str, Any]:
    """A regra de estorno como a tela a recebeu."""
    return json.loads(json.dumps(  # type: ignore[no-any-return]
        {"regras": {"estorno": m.configs.list_estorno()[0]}, "bases": []}))


def test_sugestoes_de_valor(api, m: Meses) -> None:
    [v] = [c for c in _da_base(api, m, m.b2) if c["coluna"] == "vl_icms_st"]
    assert v["sugestoes"][0] == {"coluna": "valor_do_icms_st", "titulo": "Valor do ICMS ST",
                                 "exemplos": ["100,50", "45,25", "70,10"]}
    assert (v["usar"], v["tituloUsar"]) == (None, None)


def test_o_indicador_vem_antes_porque_tem_os_valores_da_regra(api, m: Meses) -> None:
    [s] = [c for c in _da_base(api, m, m.b2) if c["coluna"] == "sit_nf"]
    assert (s["sugestoes"][0]["coluna"], s["sugestoes"][0]["exemplos"]) == ("indicador", ["N", "S"])
    assert len(s["sugestoes"]) <= 5


def test_exemplos_sao_os_primeiros_distintos_e_nao_vazios(api, m: Meses) -> None:
    obs = ["", "b", "b", "a", " ", "c", "d"]
    b = m.mes("FISCAL", Meses.B2, "03/2030",
              [["1", "jan", 1, "N", texto] for texto in obs])
    r = api.post(CONFERIR, json=m.corpo(m.a2, b)).json()
    [s] = [c for c in _colunas(r, b) if c["coluna"] == "sit_nf"]
    assert {x["coluna"]: x["exemplos"] for x in s["sugestoes"]}["obs_"] == ["b", "a", "c"]


@pytest.mark.parametrize("cabecalho", ["V", "v", "N"])
def test_coluna_com_nome_de_apelido_da_consulta(api, m: Meses, cabecalho: str) -> None:
    # "v" já foi o apelido do valor de exemplo; "n" é o do número em `como_na_tela_sql`.
    linhas = [["1", "jan", 1.5, "N", "ok", "isento" if i == 0 else i + 0.5] for i in range(30)]
    b = m.mes("FISCAL", [*Meses.B2, cabecalho], "03/2030", linhas)
    r = api.post(CONFERIR, json=m.corpo(m.a2, b))
    assert r.status_code == 200, r.text
    colunas = [c for c in _colunas(r.json(), b) if c["situacao"] == "escolher"]
    assert colunas and all(c["sugestoes"] for c in colunas)
    [v] = [c for c in colunas if c["coluna"] == "vl_icms_st"]
    exemplos = {x["coluna"]: x["exemplos"] for x in v["sugestoes"]}
    assert exemplos[cabecalho.lower()] == ["isento", "1,50", "2,50"]


def test_conferir_nao_espera_a_conciliacao_em_curso(api, m: Meses) -> None:
    tomada, fim = Event(), Event()
    solta_sozinha = []

    def conciliar() -> None:
        with m.data.use():
            tomada.set()
            solta_sozinha.append(not fim.wait(PRAZO))

    t = Thread(target=conciliar, daemon=True)
    t.start()
    assert tomada.wait(PRAZO)
    colunas = _da_base(api, m, m.b2)
    fim.set()
    t.join(PRAZO)
    assert solta_sozinha == [False]  # respondeu com a trava ainda tomada
    assert any(c["sugestoes"] for c in colunas)


def test_as_sugestoes_sao_lidas_sem_a_trava_do_banco(api, m: Meses, monkeypatch) -> None:
    lidas = colunas_valor.parecem_dinheiro
    livre = []

    def outra_tela() -> None:
        with m.store.tx():
            pass

    def espiar(*args: Any) -> list[str]:
        t = Thread(target=outra_tela, daemon=True)
        t.start()
        t.join(2.0)
        livre.append(not t.is_alive())
        return lidas(*args)

    monkeypatch.setattr(colunas_valor, "parecem_dinheiro", espiar)
    _da_base(api, m, m.b2)
    r = api.post(CONFIRMAR, json={**m.corpo(m.a2, m.b2), "confirmadas": []})
    assert r.status_code == 200
    assert livre and all(livre)


@pytest.mark.parametrize("mudanca", ["excluida", "relida", "relida_antes_de_ler", "sem_tabela"])
def test_base_que_muda_no_meio_fica_sem_sugestoes(
    api, m: Meses, monkeypatch, caplog, mudanca: str,
) -> None:
    b = m.mes("FISCAL", Meses.B2, "03/2030")
    original = servico_de_conciliacoes.sugerir

    def mudar_antes(store: Any, data: Any, a_sugerir: Any) -> None:
        if mudanca == "excluida":
            m.bases.delete_base(m.b2)
        elif mudanca != "sem_tabela":
            with m.store.tx() as tx:
                tx.execute("UPDATE bases SET leituras=leituras+1 WHERE id=?", (m.b2,))
        if mudanca in ("relida_antes_de_ler", "sem_tabela"):  # a tabela anotada já não existe
            with m.data.use() as con:
                tabela = next(s.base["tabela"] for s in a_sugerir if s.base["id"] == m.b2)
                con.execute(f'DROP TABLE "{tabela}"')
        original(store, data, a_sugerir)

    monkeypatch.setattr(servico_de_conciliacoes, "sugerir", mudar_antes)
    r = api.post(CONFERIR, json=m.corpo(m.a2, [m.b2, b]))
    assert r.status_code == 200, r.text
    sugestoes = {base: [x["sugestoes"] for x in _colunas(r.json(), base)
                        if x["situacao"] == "escolher"] for base in (m.b2, b)}
    assert sugestoes[m.b2] and not any(sugestoes[m.b2])
    assert sugestoes[b] and all(sugestoes[b])
    assert not caplog.records  # base que mudou não é erro


def test_outro_erro_de_consulta_e_registrado(api, m: Meses, monkeypatch, caplog) -> None:
    b = m.mes("FISCAL", Meses.B2, "03/2030")
    original = colunas_valor.parecem_dinheiro

    def falhar_numa(con: Any, tabela: str, colunas: list[str]) -> list[str]:
        if tabela.startswith(f"base_{m.b2}"):
            con.execute("SELECT CAST('a' AS INTEGER)")
        return original(con, tabela, colunas)

    monkeypatch.setattr(colunas_valor, "parecem_dinheiro", falhar_numa)
    r = api.post(CONFERIR, json=m.corpo(m.a2, [m.b2, b]))
    assert r.status_code == 200, r.text
    sugestoes = {base: [x["sugestoes"] for x in _colunas(r.json(), base)
                        if x["situacao"] == "escolher"] for base in (m.b2, b)}
    assert sugestoes[m.b2] and not any(sugestoes[m.b2])
    assert sugestoes[b] and all(sugestoes[b])  # o erro de uma não leva as outras
    [registro] = caplog.records
    assert (registro.levelname, registro.exc_info[0].__name__) == ("ERROR", "ConversionException")


def test_sem_nada_a_escolher_nao_le_os_valores(m: Meses, monkeypatch) -> None:
    m.confirmar(m.a2, m.b2, m.a2, m.CERTAS_A)
    m.confirmar(m.a2, m.b2, m.b2, m.CERTAS_B)

    def falhar(*args: Any) -> None:
        raise AssertionError("leu os valores")

    monkeypatch.setattr(colunas_valor, "parecem_dinheiro", falhar)
    assert {x for s in m.situacoes(m.a2, m.b2).values() for x in s.values()} == {"lembrada"}


def test_confirmar_com_a_regra_mudada_em_outra_janela(api, m: Meses) -> None:
    mostrado = _mostrado(m)
    estorno = m.configs.get_estorno(m.estorno)
    m.configs.update_estorno(m.estorno, {**estorno, "coluna_soma": "numeronf"})
    antes = api.post(CONFERIR, json=m.corpo(m.a2, m.b2)).json()
    r = api.post(CONFIRMAR, json={
        **m.corpo(m.a2, m.b2), "mostrado": mostrado,
        "confirmadas": _certas(m.b2, m.CERTAS_B)})
    assert (r.status_code, r.json()["codigo"]) == (409, "TELA_ATRASADA")
    assert api.post(CONFERIR, json=m.corpo(m.a2, m.b2)).json() == antes


def test_nome_novo_nao_e_regra_mudada(api, m: Meses) -> None:
    mostrado = _mostrado(m)
    for base, certas in ((m.a2, m.CERTAS_A), (m.b2, m.CERTAS_B)):
        r = api.post(CONFIRMAR, json={
            **m.corpo(m.a2, m.b2), "mostrado": mostrado, "confirmadas": _certas(base, certas)})
        assert r.status_code == 200, r.text
    assert {c["situacao"] for b in r.json()["bases"] for c in b["colunas"]} == {"lembrada"}
    r = api.post("/api/conciliacoes", json={**m.corpo(m.a2, m.b2), "mostrado": mostrado})
    assert r.status_code == 201, r.text


def test_confirmar_o_que_nao_serve_e_400(api, m: Meses) -> None:
    r = api.post(CONFIRMAR, json={
        **m.corpo(m.a2, m.b2), "confirmadas": _certas(m.b2, {"sit_nf": "nao_existe"})})
    assert r.status_code == 400 and "não tem a coluna escolhida" in r.json()["error"]


@pytest.mark.parametrize("confirmadas", [
    None, "x", [None], [{}], [{"baseId": "1", "coluna": "a", "usar": "b"}],
    [{"baseId": 1, "coluna": ["a"], "usar": "b"}], [{"baseId": 1, "coluna": "a", "usar": {}}],
])
def test_confirmada_mal_formada_e_recusada(api, m: Meses, confirmadas: Any) -> None:
    r = api.post(CONFIRMAR, json={**m.corpo(m.a2, m.b2), "confirmadas": confirmadas})
    assert r.status_code == 400, r.text
    assert r.json() == {"error": "As colunas confirmadas vieram em um formato que não é aceito."}


def test_remover_faz_perguntar_de_novo(api, m: Meses) -> None:
    m.confirmar(m.a2, m.b2, m.a2, m.CERTAS_A)
    assert m.situacoes(m.a2, m.b2)[m.a2] == {"numeronf": "lembrada", "periodo": "lembrada"}
    [chave] = [k for k in api.get("/api/keys").json()["data"] if k["id"] == m.chave_a]
    [nome] = [n["id"] for n in chave["outrosNomes"] if n["coluna"] == "periodo"]
    r = api.delete(f"/api/nomes-de-coluna/{nome}")
    assert (r.status_code, r.content) == (204, b"")
    assert m.situacoes(m.a2, m.b2)[m.a2] == {"numeronf": "lembrada", "periodo": "reconhecida"}
    assert api.delete(f"/api/nomes-de-coluna/{nome}").status_code == 404
