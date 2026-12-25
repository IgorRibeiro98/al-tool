"""Contagens guardadas no SQLite (as listas não tocam no DuckDB) e a etapa da rodada."""

from __future__ import annotations

import json
import logging
import threading
import time
from contextlib import contextmanager
from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.domain.avisos import ALERTA, ERRO, INFO, Aviso
from altool.engine.conciliacao import KeyDef
from altool.engine.pipeline import CancelamentoConfig, EstornoConfig, run_conciliacao
from altool.services import atribuicoes, conciliacoes, notas, retroativo
from altool.services.atribuicoes import AtribuicaoService
from altool.services.avisos import AvisosService
from altool.services.jobs import process_pending_once
from altool.services.keys import KeysService

A = [["Nota", "Estorno", "Valor"], ["1", "", 100], ["2", "", 50], ["3", "", 10], ["4", "3", -10]]
B = [["NF", "Cancelada", "Total"], ["1", "N", 100], ["2", "N", 30], ["5", "S", 9]]
ESTORNO = {"coluna_a": "estorno", "coluna_b": "nota", "coluna_soma": "valor"}
CANCELAMENTO = {"coluna_indicador": "cancelada", "valor_cancelado": "S",
                "valor_nao_cancelado": "N"}


@pytest.fixture
def c(tmp_path) -> Cenario:  # type: ignore[no-untyped-def]
    return Cenario(tmp_path)


def _bases(c: Cenario) -> tuple[int, int]:
    return (c.base("CONTABIL", A, nome="Razão", periodo="11/2025"),
            c.base("FISCAL", B, nome="Livro", periodo="11/2025"))


def _conciliar(c: Cenario, a: int, b: int, **k: Any) -> int:
    return c.conciliar(a, b, chaves=[(["nota"], ["nf"])], valor=("valor", "total"),
                       estorno=ESTORNO, cancelamento=CANCELAMENTO, **k)


def _pendente(c: Cenario, a: int, b: int) -> tuple[int, int]:
    """(job na fila, id da configuração)."""
    cfg = c.configs.create_conciliacao(
        nome="cfg", base_contabil_id=a, base_fiscal_id=b,
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nf"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="total")
    return int(c.concil.create_job({"configConciliacaoId": cfg["id"]})["id"]), int(cfg["id"])


def _item(c: Cenario, job: int) -> dict[str, Any]:
    return next(j for j in c.concil.list_jobs(page_size=1000)["data"] if j["id"] == job)


def _atribuicoes(c: Cenario) -> AtribuicaoService:
    return AtribuicaoService(c.store, c.data, KeysService(c.store))


def _atribuir(c: Cenario, a: int, b: int) -> tuple[AtribuicaoService, int]:
    keys = KeysService(c.store)
    ka = keys.create_key(nome="ka", base_tipo="CONTABIL", base_subtipo="x", columns=["nota"])
    kb = keys.create_key(nome="kb", base_tipo="FISCAL", base_subtipo="x", columns=["nf"])
    par = keys.create_pair(nome="p", contabil_key_id=ka["id"], fiscal_key_id=kb["id"])
    svc = AtribuicaoService(c.store, c.data, keys)
    run = svc.create_run({"baseOrigemId": a, "baseDestinoId": b,
                          "keysPairs": [{"keysPairId": par["id"]}],
                          "selectedColumns": ["estorno"]})
    svc.start_run(run["id"])
    assert process_pending_once(c.store, "atribuicao_runs", svc.process)
    return svc, int(run["id"])


def _proibir_duckdb(c: Cenario, monkeypatch: pytest.MonkeyPatch) -> None:
    def proibido() -> Any:
        raise AssertionError("a lista tocou no DuckDB")

    monkeypatch.setattr(c.data, "use", proibido)
    monkeypatch.setattr(c.data, "ler", proibido)


@contextmanager
def _sql(c: Cenario):  # type: ignore[no-untyped-def]
    """Os comandos que o SQLite executou."""
    feitos: list[str] = []
    c.store._con.set_trace_callback(feitos.append)
    try:
        yield feitos
    finally:
        c.store._con.set_trace_callback(None)


# ------------------------------------------------------------------ o que se grava


def test_rodada_guarda_o_resumo_e_a_lista_o_devolve_como_objeto(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    with c.data.ler() as con:
        contagem = notas.contar(con, f"conciliacao_result_{job}")

    item = _item(c, job)
    assert item["resumo"] == contagem
    assert item["resumo"]["situacao"] == contagem["situacao"]
    assert item["resumo"]["linhas"] == {"a": 4, "b": 3}
    assert item["bases"] == {
        "a": [{"id": a, "nome": "Razão", "periodo": "11/2025", "periodoChave": "2025-11",
               "linhas": 4}],
        "b": [{"id": b, "nome": "Livro", "periodo": "11/2025", "periodoChave": "2025-11",
               "linhas": 3}]}
    assert c.concil.get_with_metrics(job)["job"]["bases"] == _sem_linhas(item["bases"])
    assert c.concil.get_with_metrics(job)["job"]["resumo"] == contagem


def test_avisos_contam_sem_os_informativos(c) -> None:  # type: ignore[no-untyped-def]
    job = _conciliar(c, *_bases(c))
    AvisosService(c.store).registrar("conciliacao", job, [
        Aviso("X", INFO, "i", 1), Aviso("Y", ALERTA, "a", 7), Aviso("Z", ERRO, "e", 2)])
    assert _item(c, job)["avisos"] == 2


def test_base_guarda_as_linhas(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    linhas = {x["id"]: x["rowCount"] for x in c.bases.list_bases()["data"]}
    assert linhas == {a: 4, b: 3}
    assert c.bases.get_base(a)["rowCount"] == 4


def test_atribuicao_guarda_linhas_casadas_e_total_do_destino(c) -> None:  # type: ignore[no-untyped-def]
    svc, run = _atribuir(c, *_bases(c))
    [item] = svc.list_runs()["data"]
    assert (item["linhas"], item["total_destino"]) == (2, 3)
    assert item["avisos"] == sum(
        x["severidade"] != INFO for x in c.avisos(run, "atribuicao"))


def test_numero_e_o_que_ele_descreve_gravam_juntos(c) -> None:  # type: ignore[no-untyped-def]
    with _sql(c) as feitos:
        a, b = _bases(c)
        _conciliar(c, a, b)
        _atribuir(c, a, b)
    def um(tabela: str, coluna: str) -> list[str]:
        return [s for s in feitos if s.startswith(f"UPDATE {tabela} SET") and f"{coluna}=" in s]

    lidas = um("bases", "tabela_sqlite")[:2]  # as duas leituras; depois vêm cópias da tabela
    assert len(lidas) == 2 and all("linhas=" in s for s in lidas)
    assert "resumo=" in um("jobs_conciliacao", "result_table_name")[0]
    [run] = um("atribuicao_runs", "result_table_name")
    assert "linhas=" in run and "total_destino=" in run


@pytest.mark.parametrize("alvo", ["conciliacao", "atribuicao"])
def test_contagem_que_falha_nao_derruba_o_trabalho(c, monkeypatch, caplog, alvo) -> None:  # type: ignore[no-untyped-def]
    def falha(*_: Any) -> Any:
        raise ValueError("fornecedor secreto")

    a, b = _bases(c)
    caplog.set_level(logging.WARNING)
    if alvo == "conciliacao":
        monkeypatch.setattr(conciliacoes.notas, "contar", falha)
        job = _conciliar(c, a, b)  # `_rodar` falha se o job terminar FAILED
        item = _item(c, job)
        assert item["status"] == "DONE" and item["resumo"] is None
    else:
        monkeypatch.setattr(atribuicoes, "_contar_linhas", falha)
        svc, _ = _atribuir(c, a, b)
        [item] = svc.list_runs()["data"]
        assert item["status"] == "DONE"
        assert (item["linhas"], item["total_destino"]) == (2, None)
    assert "ValueError" in caplog.text and "secreto" not in caplog.text


# ------------------------------------------------------------------ listas


def test_listas_nao_tocam_no_duckdb(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _conciliar(c, a, b)
    _pendente(c, a, b)
    svc, _ = _atribuir(c, a, b)
    _proibir_duckdb(c, monkeypatch)
    assert c.concil.list_jobs()["total"] == 2
    assert c.bases.list_bases()["total"] == 2
    assert svc.list_runs()["total"] == 1


def test_pendente_ja_traz_as_bases(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job, _ = _pendente(c, a, b)
    item = _item(c, job)
    assert item["status"] == "PENDING" and item["resumo"] is None and item["avisos"] == 0
    assert item["bases"] == {
        "a": [{"id": a, "nome": "Razão", "periodo": "11/2025", "periodoChave": "2025-11",
               "linhas": 4}],
        "b": [{"id": b, "nome": "Livro", "periodo": "11/2025", "periodoChave": "2025-11",
               "linhas": 3}]}


def _sem_linhas(bases: dict[str, Any]) -> dict[str, Any]:
    return {x: [{k: v for k, v in base.items() if k != "linhas"} for base in lado]
            for x, lado in bases.items()}


def test_detalhe_de_quem_nao_rodou_diz_as_bases_que_usaria(c) -> None:  # type: ignore[no-untyped-def]
    """Rodar de novo uma que falhou com várias bases precisa saber quais eram."""
    a, b = _bases(c)
    outra = c.base("CONTABIL", [["Nota", "Valor"], [9, 1]], nome="Razão", periodo="10/2025")
    _, cfg = _pendente(c, a, b)
    job = c.concil.create_job({"configConciliacaoId": cfg, "basesContabeis": [outra, a]})["id"]

    def detalhe() -> dict[str, Any]:
        return c.concil.get_with_metrics(job)["job"]["bases"]

    assert [x["id"] for x in detalhe()["a"]] == [outra, a]
    assert detalhe() == _sem_linhas(_item(c, job)["bases"])
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET status='FAILED' WHERE id=?", (job,))
    assert [x["periodo"] for x in detalhe()["a"]] == ["10/2025", "11/2025"]
    c.configs.delete_conciliacao(cfg)
    assert detalhe() == _sem_linhas(_item(c, job)["bases"])


def test_detalhe_separa_as_bases_que_existem_das_excluidas(c) -> None:  # type: ignore[no-untyped-def]
    """Rodar de novo aproveita as que sobraram. A lista continua sem mostrar um lado pela metade."""
    a, b = _bases(c)
    outra = c.base("CONTABIL", [["Nota", "Valor"], [9, 1]], nome="Razão", periodo="10/2025")
    _, cfg = _pendente(c, a, b)
    job = c.concil.create_job({"configConciliacaoId": cfg, "basesContabeis": [outra, a]})["id"]

    def detalhe() -> dict[str, Any]:
        return c.concil.get_with_metrics(job)["job"]

    assert detalhe()["basesExcluidas"] == {"a": [], "b": []}

    c.bases.delete_base(outra)
    assert [x["id"] for x in detalhe()["bases"]["a"]] == [a]
    assert [x["id"] for x in detalhe()["bases"]["b"]] == [b]
    assert detalhe()["basesExcluidas"] == {"a": [outra], "b": []}
    assert _item(c, job)["bases"]["a"] == []
    assert "basesExcluidas" not in _item(c, job)


def test_detalhe_de_quem_rodou_guarda_o_nome_da_base_excluida(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    c.bases.delete_base(a)
    detalhe = c.concil.get_with_metrics(job)["job"]
    assert [(x["id"], x["nome"]) for x in detalhe["bases"]["a"]] == [(a, "Razão")]
    assert detalhe["basesExcluidas"] == {"a": [a], "b": []}


def test_pendente_com_base_excluida_fica_com_o_lado_vazio(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job, _ = _pendente(c, a, b)
    c.bases.delete_base(b)
    assert _item(c, job)["bases"]["b"] == []
    assert [x["id"] for x in _item(c, job)["bases"]["a"]] == [a]


def test_pendente_com_regra_excluida_fica_vazio(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job, cfg = _pendente(c, a, b)
    c.configs.delete_conciliacao(cfg)
    assert _item(c, job)["bases"] == {"a": [], "b": []}


def test_item_estragado_nao_derruba_a_lista(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    ruim, _ = _pendente(c, a, b)
    bom, _ = _pendente(c, a, b)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia='{', resumo='{' WHERE id=?", (ruim,))
    assert _item(c, ruim)["bases"] == {"a": [], "b": []}
    assert _item(c, ruim)["resumo"] is None
    assert _item(c, bom)["bases"]["a"]


@pytest.mark.parametrize("etapas", ["{", "5"])
def test_etapas_ilegiveis_nao_derrubam_a_lista(c, etapas) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    ruim, _ = _pendente(c, a, b)
    bom, _ = _pendente(c, a, b)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET etapas=? WHERE id=?", (etapas, ruim))
    assert _item(c, ruim)["etapas"] == []
    assert _item(c, ruim)["bases"] == {"a": [], "b": []}
    assert _item(c, bom)["etapas"] == ["conciliacao"]


def test_rodada_feita_mantem_o_nome_da_base_excluida(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    c.bases.delete_base(a)
    assert _item(c, job)["bases"]["a"] == [
        {"id": a, "nome": "Razão", "periodo": "11/2025", "periodoChave": "2025-11",
               "linhas": None}]


def test_lista_diz_as_linhas_de_hoje_sem_resumo(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job, _ = _pendente(c, a, b)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET status='FAILED' WHERE id=?", (job,))
        con.execute("UPDATE bases SET linhas=NULL WHERE id=?", (b,))
    item = _item(c, job)
    assert item["resumo"] is None
    assert [x["linhas"] for lado in "ab" for x in item["bases"][lado]] == [4, None]


def test_lista_le_as_bases_da_pagina_em_uma_consulta(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _conciliar(c, a, b)
    _conciliar(c, a, b)
    _pendente(c, a, b)
    _pendente(c, a, b)
    with _sql(c) as feitos:
        c.concil.list_jobs()
    assert len([s for s in feitos if "FROM bases" in s]) == 1


def test_fotografia_sem_periodo_usa_o_de_hoje(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    foto = json.loads(c.store.query_one(
        "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])
    for lado, base_id in (("base_a", a), ("base_b", b)):  # como antes de "partes" existir
        del foto[lado]["partes"]
        foto[lado]["id"] = base_id
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET fotografia=? WHERE id=?",
                    (json.dumps(foto), job))
    assert _item(c, job)["bases"]["a"][0]["periodo"] == "11/2025"
    assert c.concil.get_with_metrics(job)["job"]["bases"]["a"][0]["periodo"] == "11/2025"
    c.bases.delete_base(a)
    assert _item(c, job)["bases"]["a"][0]["periodo"] is None
    assert c.concil.get_with_metrics(job)["job"]["bases"]["a"][0]["periodo"] is None


def test_bases_dizem_a_chave_do_periodo_sem_mudar_o_texto(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    c.bases.patch_base(a, {"periodo": "1º tri 2025"})
    pendente, _ = _pendente(c, a, b)
    bases = _item(c, pendente)["bases"]
    assert [(x["periodo"], x["periodoChave"]) for lado in "ab" for x in bases[lado]] == [
        ("1º tri 2025", None), ("11/2025", "2025-11")]
    for bases in (_item(c, job)["bases"], c.concil.get_with_metrics(job)["job"]["bases"]):
        assert [(x["periodo"], x["periodoChave"]) for lado in "ab" for x in bases[lado]] == [
            ("11/2025", "2025-11"), ("11/2025", "2025-11")]


def test_aviso_da_base_e_o_mais_grave(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    avisos = AvisosService(c.store)
    avisos.registrar("base", a, [
        Aviso("X", INFO, "i", 1), Aviso("Y", ALERTA, "alerta", 1), Aviso("Z", ERRO, "erro 1", 1),
        Aviso("W", ERRO, "erro 2", 1)])
    avisos.registrar("base", b, [Aviso("X", INFO, "i", 1)])
    lidas = {x["id"]: x["aviso"] for x in c.bases.list_bases()["data"]}
    assert lidas == {a: {"severidade": ERRO, "mensagem": "erro 1"}, b: None}


def test_resumir_faz_uma_consulta_para_mil_donos(c) -> None:  # type: ignore[no-untyped-def]
    avisos = AvisosService(c.store)
    avisos.registrar("base", 7, [Aviso("Y", ALERTA, "a", 1), Aviso("X", INFO, "i", 1)])
    with _sql(c) as feitos:
        resumo = avisos.resumir("base", range(1, 1001))
    assert len(feitos) == 1 and len(resumo) == 1000
    assert resumo[7] == {"quantidade": 1, "pior": {"severidade": ALERTA, "mensagem": "a"}}
    assert resumo[8] == {"quantidade": 0, "pior": None}
    assert avisos.resumir("base", []) == {}


def test_mil_bases_nao_custam_uma_consulta_cada(c) -> None:  # type: ignore[no-untyped-def]
    with c.store.tx() as con:
        con.executemany("INSERT INTO bases (tipo, nome, linhas) VALUES ('FISCAL', ?, 5)",
                        [(f"b{i}",) for i in range(1000)])
        con.executemany("INSERT INTO ingest_jobs (base_id, status) VALUES (?, ?)",
                        [(i, s) for i in range(1, 1001) for s in ("FAILED", "DONE")])
    with _sql(c) as feitos:
        lista = c.bases.list_bases(page_size=1000)["data"]
    assert len(lista) == 1000 and len(feitos) <= 6
    assert {x["ingest_status"] for x in lista} == {"DONE"}
    assert all(x["ingest_job"]["base_id"] == x["id"] for x in lista)


# ------------------------------------------------------------------ etapa


@pytest.mark.parametrize("etapas,esperadas", [
    (None, ["aplicando_estorno", "aplicando_cancelamento", "conciliando"]),
    (["estorno"], ["aplicando_estorno"]),
    (["cancelamento"], ["aplicando_cancelamento"]),
    (["conciliacao"], ["conciliando"]),
])
def test_etapas_gravadas_na_rodada(c, monkeypatch, etapas, esperadas) -> None:  # type: ignore[no-untyped-def]
    vistas: list[str] = []

    def espiando(*args: Any, etapa: Any, **k: Any) -> Any:
        def gravada(nome: str) -> None:
            etapa(nome)
            vistas.append(c.store.query_one(
                "SELECT pipeline_stage FROM jobs_conciliacao")["pipeline_stage"])

        return run_conciliacao(*args, etapa=gravada, **k)

    monkeypatch.setattr(conciliacoes, "run_conciliacao", espiando)
    job = _conciliar(c, *_bases(c), **({"etapas": etapas} if etapas else {}))
    assert vistas == esperadas
    assert _item(c, job)["pipeline_stage"] == "done"


def test_etapa_nao_muda_o_resultado(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    foto = json.loads(c.store.query_one(
        "SELECT fotografia FROM jobs_conciliacao WHERE id=?", (job,))["fotografia"])

    def rodar(result: str, **k: Any) -> tuple[Any, list[Any]]:
        with c.data.use() as con:
            feito = run_conciliacao(
                con, [KeyDef(x["id"], x["a"], x["b"], x["valores"]) for x in foto["chaves"]],
                value_col_a=foto["valor_a"], value_col_b=foto["valor_b"],
                estorno=EstornoConfig(**foto["estorno"]),
                cancelamento=CancelamentoConfig(**foto["cancelamento"]),
                table_a=foto["base_a"]["tabela"], table_b=foto["base_b"]["tabela"],
                result=result, **k)
            return feito, con.execute(
                f'SELECT * FROM "{result}" ORDER BY origem, row_id').fetchall()

    etapas: list[str] = []
    assert rodar("sem") == rodar("com", etapa=etapas.append)
    assert etapas == ["aplicando_estorno", "aplicando_cancelamento", "conciliando"]


# ------------------------------------------------------------------ retroativo


def _apagar_contagens(c: Cenario) -> None:
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET resumo=NULL")
        con.execute("UPDATE bases SET linhas=NULL")
        con.execute("UPDATE atribuicao_runs SET linhas=NULL, total_destino=NULL")


ZERADO = {"situacao": {"dif": 0, "nao": 0, "nav": 0, "conc": 0}, "grupo": {"a": {}, "b": {}},
          "grupos": [], "linhas": {"a": 0, "b": 0}}


def test_preencher_completa_o_que_falta_uma_vez(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job = _conciliar(c, a, b)
    antes = _item(c, job)["resumo"]
    sem_tabela = _conciliar(c, a, b)
    _atribuir(c, a, b)
    _apagar_contagens(c)
    with c.data.use() as con:
        con.execute(f'DROP TABLE "conciliacao_result_{sem_tabela}"')
    assert retroativo.preencher(c.store, c.data) == 5  # 2 bases, 2 rodadas e 1 atribuição
    assert _item(c, job)["resumo"] == antes
    assert _item(c, sem_tabela)["resumo"] == ZERADO
    assert {x["rowCount"] for x in c.bases.list_bases()["data"]} == {4, 3}
    [run] = _atribuicoes(c).list_runs()["data"]
    assert (run["linhas"], run["total_destino"]) == (2, 3)
    assert retroativo.preencher(c.store, c.data) == 0


def test_preencher_ignora_o_que_nao_terminou(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    job, _ = _pendente(c, a, b)
    assert retroativo.preencher(c.store, c.data) == 0
    assert _item(c, job)["resumo"] is None


def test_preencher_um_erro_nao_para_os_outros(c, monkeypatch, caplog) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    ruim, bom = _conciliar(c, a, b), _conciliar(c, a, b)
    _apagar_contagens(c)
    original = notas.contar

    def contar(con: Any, tabela: str) -> Any:
        if tabela.endswith(f"_{ruim}"):
            raise ValueError("fornecedor secreto")
        return original(con, tabela)

    monkeypatch.setattr(retroativo.notas, "contar", contar)
    caplog.set_level(logging.WARNING)
    assert retroativo.preencher(c.store, c.data) == 3
    assert _item(c, ruim)["resumo"] is None and _item(c, bom)["resumo"] is not None
    assert "ValueError" in caplog.text and "secreto" not in caplog.text


def _depois_de_contar(
    c: Cenario, monkeypatch: pytest.MonkeyPatch, sql: str, *, antes: int = 0
) -> None:
    """Outro trabalho grava `sql` entre a leitura do retroativo e a gravação dele.

    `antes`: quantas contagens vêm primeiro, sem ninguém no meio.
    """
    original = c.data.ler
    vez = 0

    @contextmanager
    def ler():  # type: ignore[no-untyped-def]
        nonlocal vez
        vez += 1
        with original() as con:
            yield con
        if vez > antes:
            with c.store.tx() as tx:
                tx.execute(sql)

    monkeypatch.setattr(c.data, "ler", ler)


@pytest.mark.parametrize("novo", [
    "UPDATE bases SET linhas=99",
    "UPDATE bases SET tabela_sqlite='base_outra'",
])
def test_preencher_nao_passa_por_cima_de_base_relida(c, monkeypatch, novo) -> None:  # type: ignore[no-untyped-def]
    _bases(c)
    _apagar_contagens(c)
    _depois_de_contar(c, monkeypatch, novo)
    assert retroativo.preencher(c.store, c.data) == 0
    assert {r["linhas"] for r in c.store.query_all("SELECT linhas FROM bases")} <= {99, None}


@pytest.mark.parametrize("novo", [
    """UPDATE jobs_conciliacao SET resumo='{"novo": 1}'""",
    "UPDATE jobs_conciliacao SET result_table_name='outra'",
    "DELETE FROM jobs_conciliacao",
])
def test_preencher_nao_passa_por_cima_de_rodada_alterada(c, monkeypatch, novo) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _conciliar(c, a, b)
    with c.store.tx() as con:
        con.execute("UPDATE jobs_conciliacao SET resumo=NULL")
    _depois_de_contar(c, monkeypatch, novo, antes=2)  # as duas bases
    assert retroativo.preencher(c.store, c.data) == 0


def test_preencher_usa_o_total_da_epoca_se_o_aviso_o_diz(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _atribuir(c, a, b)  # 2 casadas e 1 sem correspondência
    _apagar_contagens(c)
    c.bases.delete_base(b)
    retroativo.preencher(c.store, c.data)
    [run] = _atribuicoes(c).list_runs()["data"]
    assert (run["linhas"], run["total_destino"]) == (2, 3)


def _reler_depois(c: Cenario, base_id: int, linhas: list) -> None:
    """Outra planilha lida na base depois do que já rodou."""
    with c.store.tx() as con:
        for tabela in ("atribuicao_runs", "ingest_jobs"):
            con.execute(f"UPDATE {tabela} SET created_at=datetime(created_at, '-1 hour'), "
                        "updated_at=datetime(updated_at, '-1 hour')")
        con.execute("UPDATE bases SET arquivo_caminho=? WHERE id=?",
                    (str(c.arquivo(linhas)), base_id))
    c.ingerir(base_id)


def test_preencher_nao_usa_o_total_de_um_destino_relido(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _atribuir(c, a, c.base("FISCAL", B[:3]))  # 2 de 2: sem aviso de linha sem par
    destino = c.store.query_one("SELECT base_destino_id d FROM atribuicao_runs")["d"]
    _apagar_contagens(c)
    _reler_depois(c, destino, [B[0], *[["1", "N", 1]] * 10])
    retroativo.preencher(c.store, c.data)
    [run] = _atribuicoes(c).list_runs()["data"]
    assert (run["linhas"], run["total_destino"]) == (2, None)


def test_preencher_completa_o_total_que_faltou(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _atribuir(c, a, b)
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET total_destino=NULL")
    assert retroativo.preencher(c.store, c.data) == 1
    [run] = _atribuicoes(c).list_runs()["data"]
    assert (run["linhas"], run["total_destino"]) == (2, 3)
    assert retroativo.preencher(c.store, c.data) == 0


def test_preencher_sem_total_possivel_nao_conta_como_preenchido(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _atribuir(c, a, c.base("FISCAL", B[:3]))
    destino = c.store.query_one("SELECT base_destino_id d FROM atribuicao_runs")["d"]
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET total_destino=NULL")
    c.bases.delete_base(destino)
    assert retroativo.preencher(c.store, c.data) == 0


@pytest.mark.parametrize("coluna", ["linhas", "total_destino"])
def test_preencher_nao_troca_numero_de_atribuicao_ja_gravado(c, monkeypatch, coluna) -> None:  # type: ignore[no-untyped-def]
    _atribuir(c, *_bases(c))
    with c.store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET total_destino=NULL")
    _depois_de_contar(c, monkeypatch, f"UPDATE atribuicao_runs SET {coluna}=99")
    retroativo.preencher(c.store, c.data)
    assert c.store.query_one(f"SELECT {coluna} n FROM atribuicao_runs")["n"] == 99


def test_preencher_comeca_pelo_mais_novo(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    _conciliar(c, a, b)
    _conciliar(c, a, b)
    _atribuir(c, a, b)
    _atribuir(c, a, b)
    _apagar_contagens(c)
    with _sql(c) as feitos:
        retroativo.preencher(c.store, c.data)

    def ordem(tabela: str) -> list[int]:
        return [int(s.split(" id=")[1].split()[0]) for s in feitos
                if s.startswith(f"UPDATE {tabela} SET")]

    for tabela in ("bases", "jobs_conciliacao", "atribuicao_runs"):
        assert ordem(tabela) == [2, 1], tabela


def test_preencher_para_quando_o_app_fecha(c) -> None:  # type: ignore[no-untyped-def]
    _bases(c)
    _apagar_contagens(c)
    parar = threading.Event()
    parar.set()
    assert retroativo.preencher(c.store, c.data, parar=parar) == 0


def test_app_preenche_em_segundo_plano(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    a, _ = _bases(c)
    _apagar_contagens(c)
    vistas: list[threading.Thread] = []
    original = retroativo.preencher

    def preencher(*args: Any, **k: Any) -> int:
        vistas.append(threading.current_thread())
        return original(*args, **k)

    monkeypatch.setattr(retroativo, "preencher", preencher)
    with TestClient(create_app(store=c.store, data=c.data)) as cliente:
        for _ in range(100):
            linhas = {x["id"]: x["rowCount"] for x in cliente.get("/api/bases").json()["data"]}
            if linhas[a]:
                break
            time.sleep(0.05)
    assert linhas[a] == 4
    assert vistas[0].daemon and not vistas[0].is_alive()


def test_base_do_cadastro_diz_a_chave_do_periodo(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _bases(c)
    c.bases.patch_base(b, {"periodo": "dez/25"})
    assert {x["id"]: x["periodoChave"] for x in c.bases.list_bases()["data"]} == {
        a: "2025-11", b: None}
    assert c.bases.get_base(a)["periodoChave"] == "2025-11"
