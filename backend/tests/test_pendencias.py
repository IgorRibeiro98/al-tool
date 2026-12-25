"""O que falta conciliar: a regra (`o_que_falta`) e a rota que a alimenta."""

from __future__ import annotations

from typing import Any

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.services.pendencias import o_que_falta


@pytest.fixture
def c(tmp_path) -> Cenario:  # type: ignore[no-untyped-def]
    return Cenario(tmp_path)


def _base(i: int, tipo: str, periodo: str, **campos: Any) -> dict[str, Any]:
    return {"id": i, "tipo": tipo, "nome": f"Base {i}", "periodo": periodo, "linhas": 10, **campos}


def _rodada(a: list[str], b: list[str]) -> dict[str, list[str]]:
    return {"a": a, "b": b}


def _periodos(saida: list[dict[str, Any]]) -> list[str]:
    return [p["periodo"] for p in saida]


# ------------------------------------------------------------------ a regra


def test_so_depois_do_ultimo_conciliado() -> None:
    bases = [_base(1, "CONTABIL", "09/2025"), _base(2, "CONTABIL", "10/2025"),
             _base(3, "FISCAL", "10-2025"), _base(4, "CONTABIL", "11/2025"),
             _base(5, "FISCAL", "2025-11"), _base(6, "CONTABIL", "12/2025")]
    saida = o_que_falta(bases, [_rodada(["10/2025"], ["2025-10"])])
    assert _periodos(saida) == ["2025-12", "2025-11"]
    assert saida[0] == {"periodo": "2025-12", "a": [{"id": 6, "nome": "Base 6", "linhas": 10}],
                        "b": []}
    assert [x["id"] for x in saida[1]["a"] + saida[1]["b"]] == [4, 5]


def test_sem_nenhuma_conciliacao_mostra_as_tres_mais_novas() -> None:
    bases = [_base(i, "CONTABIL", p) for i, p in
             enumerate(["11/2025", "01/2026", "09/2025", "12/2025", "10/2025"], 1)]
    assert _periodos(o_que_falta(bases, [])) == ["2026-01", "2025-12", "2025-11"]
    assert _periodos(o_que_falta(bases, [], limite=1)) == ["2026-01"]


def test_lados_em_rodadas_diferentes_nao_contam() -> None:
    bases = [_base(1, "CONTABIL", "10/2025"), _base(2, "FISCAL", "11/2025")]
    rodadas = [_rodada(["10/2025"], ["11/2025"])]
    assert _periodos(o_que_falta(bases, rodadas)) == ["2025-11", "2025-10"]


def test_periodo_que_nao_e_mes_nao_gera_aviso() -> None:
    bases = [_base(1, "CONTABIL", "1º tri 2025"), _base(2, "FISCAL", ""),
             {**_base(3, "FISCAL", ""), "periodo": None}]
    assert o_que_falta(bases, [_rodada(["dez/25"], ["dez/25"])]) == []


def test_base_que_nao_serve_nao_conta_nem_falta() -> None:
    nao = {"pronta": False}
    bases = [_base(1, "CONTABIL", "12/2025"), _base(2, "FISCAL", "12/2025", **nao),
             _base(3, "CONTABIL", "11/2025", **nao),
             _base(4, "CONTABIL", "10/2025"), _base(5, "CONTABIL", "10/2025", **nao)]
    saida = o_que_falta(bases, [])
    assert _periodos(saida) == ["2025-10"]
    assert [x["id"] for x in saida[0]["a"]] == [4]


def test_rodada_em_andamento_tira_o_periodo_sem_marcar_o_ultimo() -> None:
    bases = [_base(1, "CONTABIL", "10/2025"), _base(2, "CONTABIL", "11/2025"),
             _base(3, "FISCAL", "11/2025"), _base(4, "CONTABIL", "12/2025")]
    saida = o_que_falta(bases, [], em_andamento=[_rodada(["11/2025"], ["11/2025"])])
    assert _periodos(saida) == ["2025-12", "2025-10"]


def test_rodada_com_varias_bases_concilia_os_periodos_dos_dois_lados() -> None:
    bases = [_base(1, "CONTABIL", "10/2025"), _base(2, "CONTABIL", "11/2025"),
             _base(3, "CONTABIL", "12/2025")]
    rodada = _rodada(["10/2025", "11/2025", "12/2025"], ["10/2025", "11/2025"])
    assert _periodos(o_que_falta(bases, [rodada])) == ["2025-12"]


# ------------------------------------------------------------------ com o store

LINHAS_A = [["Nota", "Estorno", "Valor"], ["1", "", 100]]
LINHAS_B = [["NF", "Cancelada", "Total"], ["1", "N", 100]]


def _par(c: Cenario, periodo: str) -> tuple[int, int]:
    return (c.base("CONTABIL", LINHAS_A, nome="Razão", periodo=periodo),
            c.base("FISCAL", LINHAS_B, nome="Livro", periodo=periodo))


def _conciliar(c: Cenario, a: int, b: int, **k: Any) -> int:
    return c.conciliar(a, b, chaves=[(["nota"], ["nf"])], valor=("valor", "total"), **k)


def _sql(c: Cenario, comando: str, *params: Any) -> None:
    with c.store.tx() as con:
        con.execute(comando, params)


def _falta(c: Cenario) -> list[dict[str, Any]]:
    return c.concil.pendencias()


def test_rota_diz_o_que_falta_sem_tocar_no_duckdb(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    _conciliar(c, *_par(c, "10/2025"))
    a, b = _par(c, "11/2025")
    so = c.base("CONTABIL", LINHAS_A, nome="Razão", periodo="12/2025")

    def proibido() -> Any:
        raise AssertionError("a lista tocou no DuckDB")

    with TestClient(create_app(store=c.store, data=c.data)) as cliente:
        monkeypatch.setattr(c.data, "use", proibido)
        monkeypatch.setattr(c.data, "ler", proibido)
        resposta = cliente.get("/api/conciliacoes/pendencias")
        monkeypatch.undo()
    assert resposta.status_code == 200
    assert resposta.json() == {"data": [
        {"periodo": "2025-12", "a": [{"id": so, "nome": "Razão", "linhas": 1}], "b": []},
        {"periodo": "2025-11", "a": [{"id": a, "nome": "Razão", "linhas": 1}],
         "b": [{"id": b, "nome": "Livro", "linhas": 1}]},
    ]}


def test_leitura_na_fila_conta_e_leitura_que_falhou_nao(c) -> None:  # type: ignore[no-untyped-def]
    for periodo, status in (("10/2025", "PENDING"), ("11/2025", "RUNNING"), ("12/2025", "FAILED")):
        [base] = c.bases.create_bases([{"tipo": "CONTABIL", "nome": "n", "periodo": periodo}])
        c.bases.enqueue_ingest(base["id"])
        _sql(c, "UPDATE ingest_jobs SET status=? WHERE base_id=?", status, base["id"])
    c.bases.create_bases([{"tipo": "CONTABIL", "nome": "nunca lida", "periodo": "09/2025"}])
    assert _periodos(_falta(c)) == ["2025-11", "2025-10"]


def test_vale_o_periodo_de_hoje_e_o_da_foto_se_a_base_saiu(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _par(c, "10/2025")
    _conciliar(c, a, b)
    c.base("CONTABIL", LINHAS_A, periodo="11/2025")
    for base in (a, b):
        c.bases.patch_base(base, {"periodo": "12/2025"})
    assert _falta(c) == []  # corrigido para 12: o 11 ficou antes do último conciliado
    c.bases.delete_base(a)
    c.bases.delete_base(b)
    assert _periodos(_falta(c)) == ["2025-11"]  # excluídas: vale 10/2025, o da fotografia


def test_excluida_a_base_o_periodo_da_foto_ainda_marca_o_ultimo(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _par(c, "11/2025")
    _conciliar(c, a, b)
    c.bases.delete_base(a)
    c.bases.delete_base(b)
    c.base("CONTABIL", LINHAS_A, periodo="10/2025")
    assert _falta(c) == []


@pytest.mark.parametrize("status", ["PENDING", "RUNNING"])
def test_rodada_na_fila_ou_rodando(c, status) -> None:  # type: ignore[no-untyped-def]
    c.base("CONTABIL", LINHAS_A, periodo="10/2025")
    a, b = _par(c, "11/2025")
    cfg = c.configs.create_conciliacao(
        nome="cfg", base_contabil_id=a, base_fiscal_id=b,
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nf"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="total")
    job = c.concil.create_job({"configConciliacaoId": cfg["id"]})["id"]
    _sql(c, "UPDATE jobs_conciliacao SET status=? WHERE id=?", status, job)
    assert _periodos(_falta(c)) == ["2025-10"]
    _sql(c, "UPDATE jobs_conciliacao SET status='FAILED' WHERE id=?", job)
    assert _periodos(_falta(c)) == ["2025-11", "2025-10"]


def test_so_estorno_nao_concilia_nem_tira_da_lista(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _par(c, "11/2025")
    regra = c.configs.create_estorno(
        nome="e", base_id=a, coluna_a="estorno", coluna_b="nota", coluna_soma="valor")
    c.rodar({"etapas": ["estorno"], "configEstornoId": regra["id"], "nome": "só estorno"})
    assert _periodos(_falta(c)) == ["2025-11"]
    # nem na fila
    c.concil.create_job({"etapas": ["estorno"], "configEstornoId": regra["id"]})
    assert _periodos(_falta(c)) == ["2025-11"]


def test_rodada_antiga_sem_fotografia_usa_as_bases_que_aponta(c) -> None:  # type: ignore[no-untyped-def]
    a, b = _par(c, "11/2025")
    _conciliar(c, a, b)
    _sql(c, "UPDATE jobs_conciliacao SET fotografia=NULL, etapas=NULL")
    assert _falta(c) == []
    _sql(c, "DELETE FROM configs_conciliacao")
    assert _periodos(_falta(c)) == ["2025-11"]


def test_rodada_ou_base_estragada_nao_derruba(c) -> None:  # type: ignore[no-untyped-def]
    _conciliar(c, *_par(c, "10/2025"))
    ruim = _conciliar(c, *_par(c, "11/2025"))
    outra = _conciliar(c, *_par(c, "12/2025"))
    _sql(c, "UPDATE jobs_conciliacao SET fotografia='{' WHERE id=?", ruim)
    _sql(c, "UPDATE jobs_conciliacao SET etapas='5' WHERE id=?", outra)
    [torta] = c.bases.create_bases([{"tipo": "CONTABIL", "nome": "n", "periodo": "01/2026"}])
    _sql(c, "UPDATE bases SET periodo=x'00ff', nome=NULL WHERE id=?", torta["id"])
    assert _periodos(_falta(c)) == ["2025-12", "2025-11"]


def test_fotografia_com_id_estragado_nao_derruba_a_resposta(c) -> None:  # type: ignore[no-untyped-def]
    _conciliar(c, *_par(c, "10/2025"))
    ruim = _conciliar(c, *_par(c, "11/2025"))
    _sql(c, "UPDATE jobs_conciliacao SET fotografia="
            "json_set(fotografia, '$.base_a.partes[0].id', json('[1]')) WHERE id=?", ruim)
    assert _periodos(_falta(c)) == ["2025-11"]
    lista = {j["id"]: j["bases"] for j in c.concil.list_jobs()["data"]}
    assert lista[ruim]["a"] == [] and lista[ruim]["b"]
