"""Avisos de qualidade: gravação, ordem, API e limpeza junto com o dono."""

from __future__ import annotations

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.domain.avisos import Aviso
from altool.metadata.store import MetadataStore
from altool.services.avisos import AvisosService
from altool.services.conciliacoes import ConciliacaoService
from altool.services.maintenance import MaintenanceService


@pytest.fixture
def svc() -> AvisosService:
    store = MetadataStore(":memory:")
    store.bootstrap()
    return AvisosService(store)


def test_registrar_substitui(svc: AvisosService) -> None:
    svc.registrar("base", 1, [Aviso("A", "info", "a", 1), Aviso("B", "info", "b", 1)])
    svc.registrar("base", 2, [Aviso("A", "info", "a", 1)])
    svc.registrar("base", 1, [Aviso("C", "erro", "c", 3)])
    assert [a["codigo"] for a in svc.listar("base", 1)] == ["C"]
    assert len(svc.listar("base", 2)) == 1


def test_ordem_por_severidade(svc: AvisosService) -> None:
    svc.registrar("base", 1, [Aviso("I", "info", "", 1), Aviso("E", "erro", "", 1),
                              Aviso("A", "alerta", "", 1)])
    assert [a["severidade"] for a in svc.listar("base", 1)] == ["erro", "alerta", "info"]


def test_exemplos_limitados(svc: AvisosService) -> None:
    svc.registrar("base", 1, [Aviso("X", "erro", "m", 50, [{"n": i} for i in range(50)])])
    [a] = svc.listar("base", 1)
    assert len(a["exemplos"]) == 20 and a["quantidade"] == 50


def test_escopo_invalido(svc: AvisosService) -> None:
    with pytest.raises(ValueError, match="escopo"):
        svc.registrar("outro", 1, [])


def _cenario(tmp_path) -> tuple[Cenario, int, int, int]:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [1, 10]])
    b = c.base("FISCAL", [["Nota", "Valor"], [1, 10]])
    return c, a, b, c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))


def test_api(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, a, _b, job = _cenario(tmp_path)
    avisos = AvisosService(c.store)
    avisos.registrar("base", a, [Aviso("X", "info", "m", 1)])
    avisos.registrar("conciliacao", job, [Aviso("Y", "erro", "m", 2)])
    api = TestClient(create_app(c.store, c.data))
    assert api.get(f"/api/bases/{a}/avisos").json()["data"][0]["codigo"] == "X"
    assert api.get(f"/api/conciliacoes/{job}/avisos").json()["data"][0]["quantidade"] == 2
    for rota in ("bases/99", "conciliacoes/99", "atribuicoes/runs/99"):
        assert api.get(f"/api/{rota}/avisos").status_code == 404


def test_ler_os_avisos_nao_conta_o_resultado(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    c, _a, _b, job = _cenario(tmp_path)
    monkeypatch.setattr(ConciliacaoService, "_metrics", lambda *_: pytest.fail("leu o resultado inteiro"))
    assert TestClient(create_app(c.store, c.data)).get(f"/api/conciliacoes/{job}/avisos").status_code == 200


def test_excluir_o_dono_apaga_os_avisos(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, a, b, job = _cenario(tmp_path)
    avisos = AvisosService(c.store)
    for escopo, i in (("base", a), ("base", b), ("conciliacao", job)):
        avisos.registrar(escopo, i, [Aviso("X", "info", "m", 1)])
    c.concil.delete(job)
    c.bases.delete_base(a)
    assert avisos.listar("conciliacao", job) == [] and avisos.listar("base", a) == []
    MaintenanceService(c.store, c.data).cleanup()
    assert avisos.listar("base", b) == []


def test_banco_antigo_ganha_a_tabela(tmp_path) -> None:  # type: ignore[no-untyped-def]
    path = tmp_path / "velho.sqlite"
    velho = MetadataStore(path)
    velho.bootstrap()
    with velho.tx() as con:
        con.execute("DROP TABLE avisos")
        con.execute("INSERT INTO bases (tipo, nome) VALUES ('FISCAL', 'x')")
    velho.close()
    novo = MetadataStore(path)
    novo.bootstrap()
    assert AvisosService(novo).listar("base", 1) == []
    assert novo.query_one("SELECT nome FROM bases")["nome"] == "x"  # type: ignore[index]
