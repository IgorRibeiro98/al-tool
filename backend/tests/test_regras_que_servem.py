"""Quais regras acham todas as colunas nas bases marcadas, em cada etapa."""

from __future__ import annotations

import sqlite3
from typing import Any

import duckdb
import pytest
from cenario import Cenario
from fastapi.testclient import TestClient
from meses import Meses

from altool.api.app import create_app
from altool.services import sugestoes_de_nomes

ROTA = "/api/conciliacoes/regras-que-servem"
NENHUMA: dict[str, list[int]] = {"conciliacao": [], "estorno": [], "cancelamento": []}


@pytest.fixture
def m(tmp_path) -> Meses:  # type: ignore[no-untyped-def]
    return Meses(tmp_path)


@pytest.fixture
def api(m: Meses) -> TestClient:
    return TestClient(create_app(m.store, m.data))


def _todas(m: Meses) -> dict[str, list[int]]:
    return {"conciliacao": [m.regra], "estorno": [m.estorno], "cancelamento": [m.cancelamento]}


def _estorno(c: Cenario, **campos: Any) -> int:
    return int(c.configs.create_estorno(**{
        "nome": "Outro", "base_id": 1, "coluna_a": "estorno_c_", "coluna_b": "numeronf",
        "coluna_soma": "valor", **campos})["id"])


def _executar(m: Meses, sql: str, *valores: object) -> None:
    with m.store.tx() as tx:
        tx.execute(sql, valores)


# ---------------------------------------------------------------------- quem serve
def test_serve_quem_acha_todas_as_colunas(m: Meses) -> None:
    m.regra_com(valor=("saldo", "total_da_nota"))  # de outro cliente
    assert m.concil.regras_que_servem([m.a1], [m.b1])["conciliacao"] == [m.regra]
    assert m.concil.regras_que_servem([m.a2], [m.b2])["conciliacao"] == []  # falta vl_icms_st
    m.confirmar(m.a2, m.b2, m.b2, Meses.CERTAS_B)
    # Na a2 ninguém confirmou nada: todas são reconhecidas.
    assert m.concil.regras_que_servem([m.a2], [m.b2])["conciliacao"] == [m.regra]


def test_cada_etapa_e_conferida_sozinha(m: Meses) -> None:
    # Na b2 falta conferir o valor e o indicador; o estorno não depende dela.
    assert m.concil.regras_que_servem([m.a2], [m.b2]) == {**NENHUMA, "estorno": [m.estorno]}


def test_so_um_lado_marcado(m: Meses) -> None:
    assert m.concil.regras_que_servem([m.a1], []) == {**NENHUMA, "estorno": [m.estorno]}
    assert m.concil.regras_que_servem([], [m.b1]) == {**NENHUMA, "cancelamento": [m.cancelamento]}


def test_sem_nenhuma_base_nenhuma_regra_serve(m: Meses) -> None:
    assert m.concil.regras_que_servem([], []) == NENHUMA


def test_com_duas_bases_no_lado_tem_de_servir_as_duas(m: Meses) -> None:
    outra = m.mes("CONTABIL", Meses.A1, "03/2030")
    sem_valor = m.mes("CONTABIL", ["NumeroNF", "Periodo", "Saldo", "Estorno c/", "Hist"], "04/2030")
    assert m.concil.regras_que_servem([m.a1, outra], [m.b1]) == _todas(m)
    for ids in ([m.a1, sem_valor], [sem_valor, m.a1]):
        assert m.concil.regras_que_servem(ids, [m.b1]) == {
            **NENHUMA, "cancelamento": [m.cancelamento]}


def test_bases_que_nao_se_juntam_nao_servem(m: Meses) -> None:
    # Cada uma serve sozinha, mas "NumeroNF" tem um nome interno em cada.
    assert m.concil.regras_que_servem([m.a2], [m.b1]) == _todas(m)
    assert m.concil.regras_que_servem([m.a1, m.a2], [m.b1]) == {
        **NENHUMA, "cancelamento": [m.cancelamento]}


def test_a_copia_que_falta_nao_impede(tmp_path) -> None:  # type: ignore[no-untyped-def]
    m = Meses(tmp_path, valor=("inverter_valor", "inverter_vl_icms_st"))
    a, b = m.mes("CONTABIL", Meses.A1, "03/2030"), m.mes("FISCAL", Meses.B1, "03/2030")
    assert "inverter_valor" not in {c["sqlite_name"] for c in m.bases.get_columns(a)}
    assert m.concil.regras_que_servem([a], [b])["conciliacao"] == [m.regra]


def test_coluna_sem_titulo_reconhecida_serve_e_a_escolher_nao(m: Meses) -> None:
    def base(*cabecalho: str) -> int:
        return m.mes("CONTABIL", list(cabecalho), "05/2030", [["1", "2", 3.5, "4"]])

    da_regra = base("Doc", "Valor", "", "Obs")
    regra = _estorno(m, base_id=da_regra, coluna_a="col_2", coluna_b="doc")

    def servem(b: int) -> bool:
        assert "col_2" in {c["sqlite_name"] for c in m.bases.get_columns(b)}
        return regra in m.concil.regras_que_servem([b], [])["estorno"]

    assert servem(da_regra)
    assert servem(base("Doc", "Valor", "", "Texto"))  # reconhecida pelo nome interno

    com_titulo = base("Doc", "Valor", "Par", "Filial")
    m.concil.confirmar_nomes({
        "etapas": ["estorno"], "configEstornoId": regra, "basesContabeis": [com_titulo],
        "confirmadas": [{"baseId": com_titulo, "coluna": "col_2", "usar": "par"}]})
    # A `col_2` existe, mas "Par" já foi confirmada em outra planilha: é preciso perguntar.
    assert not servem(base("Doc", "Valor", "", "Par"))


# ------------------------------------------------------------------ regras de fora
def test_estorno_e_cancelamento_inativos_nao_entram(m: Meses) -> None:
    _estorno(m, ativa=False)
    m.configs.create_cancelamento(nome="Inativo", base_id=m.b1, coluna_indicador="sit_nf",
                                  valor_cancelado="S", ativa=False)
    assert m.concil.regras_que_servem([m.a1], [m.b1]) == _todas(m)


def test_sem_dizer_se_e_ativa_a_regra_vale(m: Meses) -> None:  # como na tela
    _executar(m, "UPDATE configs_estorno SET ativa=NULL")
    _executar(m, "UPDATE configs_cancelamento SET ativa=NULL")
    assert m.concil.regras_que_servem([m.a1], [m.b1]) == _todas(m)


@pytest.mark.parametrize("estrago", [
    "UPDATE keys_definitions SET columns='[]'",
    "DELETE FROM configs_conciliacao_keys",
    "UPDATE configs_conciliacao SET coluna_conciliacao_fiscal=NULL",
    "UPDATE configs_conciliacao SET coluna_conciliacao_contabil=''",
])
def test_regra_incompleta_nao_entra(
    m: Meses, estrago: str, caplog: pytest.LogCaptureFixture
) -> None:
    if "keys" in estrago:  # sem as chaves, valeriam as colunas gravadas na regra
        _executar(m, "UPDATE configs_conciliacao SET chaves_contabil='{}', chaves_fiscal='{}'")
    _executar(m, estrago)
    assert m.concil.regras_que_servem([m.a1], [m.b1]) == {**_todas(m), "conciliacao": []}
    assert not caplog.records  # não há nada errado, e a tela pergunta a cada base marcada


def test_estorno_sem_uma_das_colunas_nao_entra(m: Meses) -> None:
    _estorno(m, coluna_soma="")
    assert m.concil.regras_que_servem([m.a1], [])["estorno"] == [m.estorno]


def test_regra_estragada_nao_derruba_as_outras(
    m: Meses, caplog: pytest.LogCaptureFixture
) -> None:
    ruim = m.regra_com(valor=("valor", "vl_icms_st"))
    _executar(m, "UPDATE configs_conciliacao SET chaves_contabil='{segredo' WHERE id=?", ruim)
    assert m.concil.regras_que_servem([m.a1], [m.b1]) == _todas(m)
    assert f"Regra de conciliacao {ruim}" in caplog.text and "segredo" not in caplog.text


@pytest.mark.parametrize(("erro", "status"), [
    (duckdb.OutOfMemoryException("sem memória"), 507),
    (duckdb.IOException("disco"), 500),
    (sqlite3.OperationalError("banco ocupado"), 500),
])
def test_falha_do_banco_nao_vira_lista_pela_metade(
    m: Meses, monkeypatch: pytest.MonkeyPatch, erro: Exception, status: int
) -> None:
    def falhar(*_: Any) -> bool:
        raise erro

    monkeypatch.setattr(m.concil.nomes.__class__, "serve", falhar)
    with pytest.raises(type(erro)):
        m.concil.regras_que_servem([m.a1], [m.b1])
    api = TestClient(create_app(m.store, m.data), raise_server_exceptions=False)
    assert api.get(ROTA, params={"a": m.a1, "b": m.b1}).status_code == status


def test_regra_excluida_sai_e_as_outras_ficam(m: Meses) -> None:
    outra = m.regra_com(valor=("valor", "vl_icms_st"))
    m.rodar(m.corpo(m.a1, m.b1, configConciliacaoId=outra))
    m.configs.delete_conciliacao(outra)
    m.configs.delete_estorno(m.estorno)
    assert m.concil.regras_que_servem([m.a1], [m.b1]) == {**_todas(m), "estorno": []}


# --------------------------------------------------------------------------- ordem
def test_primeiro_a_usada_mais_recentemente(m: Meses) -> None:
    valor = ("valor", "vl_icms_st")
    segunda, terceira, quarta = (m.regra_com(valor=valor) for _ in range(3))

    def ordem() -> list[int]:
        return m.concil.regras_que_servem([m.a1], [m.b1])["conciliacao"]

    assert ordem() == [quarta, terceira, segunda, m.regra]  # nunca usadas: da mais nova
    m.rodar(m.corpo(m.a1, m.b1))
    m.rodar(m.corpo(m.a1, m.b1, configConciliacaoId=segunda))
    assert ordem() == [segunda, m.regra, quarta, terceira]
    m.rodar(m.corpo(m.a1, m.b1))
    assert ordem() == [m.regra, segunda, quarta, terceira]
    m.concil.create_job(m.corpo(m.a1, m.b1, configConciliacaoId=quarta))  # não terminou
    assert ordem() == [m.regra, segunda, quarta, terceira]
    falhou = m.concil.create_job(m.corpo(m.a1, m.b1, configConciliacaoId=terceira))
    _executar(m, "UPDATE jobs_conciliacao SET status='FAILED' WHERE id=?", falhou["id"])
    assert ordem() == [m.regra, segunda, quarta, terceira]
    [ultima] = m.store.query_all("SELECT max(id) AS id FROM jobs_conciliacao WHERE status='DONE'")
    m.concil.delete(ultima["id"])  # vale a mais recente das que ficaram
    assert ordem() == [segunda, m.regra, quarta, terceira]


def test_so_conta_o_uso_naquela_etapa(m: Meses) -> None:
    outro = _estorno(m)
    m.rodar(m.corpo(m.a1, m.b1))
    # A regra foi junto no pedido, mas o estorno não rodou.
    m.rodar(m.corpo(m.a1, m.b1, configEstornoId=outro, etapas=["conciliacao"]))
    assert m.concil.regras_que_servem([m.a1], [])["estorno"] == [m.estorno, outro]
    # Conciliação antiga, sem as etapas: as regras escolhidas rodaram.
    _executar(m, "UPDATE jobs_conciliacao SET etapas=NULL")
    assert m.concil.regras_que_servem([m.a1], [])["estorno"] == [outro, m.estorno]


# --------------------------------------------------------------------------- bases
def test_base_nao_lida_ou_que_nao_existe_e_ignorada(m: Meses) -> None:
    [nova] = m.bases.create_bases([{"tipo": "CONTABIL", "nome": "Nova", "subtype": "x",
                                    "arquivo_caminho": str(m.arquivo([["Saldo"], [1]]))}])
    for estranha in (int(nova["id"]), 999, 0, -1, 10**30):
        assert m.concil.regras_que_servem([m.a1, estranha], [m.b1]) == _todas(m)
        assert m.concil.regras_que_servem([estranha], [m.b1]) == {
            **NENHUMA, "cancelamento": [m.cancelamento]}


def test_base_repetida_conta_uma_vez(m: Meses) -> None:
    assert m.concil.regras_que_servem([m.a1, m.a1], [m.b1, m.b1]) == _todas(m)


# ----------------------------------------------------------------------------- API
def test_pela_api(api: TestClient, m: Meses) -> None:
    r = api.get(ROTA, params={"a": [m.a1, m.a1], "b": m.b1})
    assert (r.status_code, r.json()) == (200, _todas(m))
    r = api.get(ROTA)
    assert (r.status_code, r.json()) == (200, NENHUMA)


def test_id_que_nao_e_numero_e_recusado(api: TestClient) -> None:
    assert api.get(ROTA, params={"a": "x"}).status_code == 422


def test_nao_grava_nada_nem_le_valores(
    api: TestClient, m: Meses, monkeypatch: pytest.MonkeyPatch
) -> None:
    def proibido(*_: Any, **__: Any) -> None:
        raise AssertionError("não era para procurar sugestões")

    monkeypatch.setattr("altool.services.conciliacoes.sugerir", proibido)
    monkeypatch.setattr(sugestoes_de_nomes, "sugerir", proibido)

    def tudo() -> list[str]:
        with m.store.tx() as tx:
            return list(tx.iterdump())

    def tabelas() -> list[tuple[Any, ...]]:
        with m.data.use() as con:
            return con.execute("SELECT table_name, column_name FROM information_schema.columns "
                               "ORDER BY ALL").fetchall()

    antes = tudo(), tabelas()
    assert api.get(ROTA, params={"a": m.a2, "b": m.b2}).json()["conciliacao"] == []
    assert (tudo(), tabelas()) == antes
