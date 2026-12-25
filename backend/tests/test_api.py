"""Contrato mínimo da API (Fase 0): /health responde e valida via Pydantic."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from altool.api.app import create_app


def test_health_ok() -> None:
    client = TestClient(create_app())
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["engine"] == "duckdb+polars"
    assert body["duckdb"]  # versão não-vazia
    assert body["version"] == "0.1.0"


def test_spa_index_no_cache(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """O index.html do SPA precisa ir com no-cache — senão o Electron serve build antigo."""
    (tmp_path / "index.html").write_text("<!doctype html><title>app</title>", encoding="utf-8")
    (tmp_path / "assets").mkdir()
    monkeypatch.setenv("CLIENT_DIST", str(tmp_path))
    client = TestClient(create_app())

    # Rota do SPA (fallback) → index.html com Cache-Control no-cache.
    resp = client.get("/conciliacoes/1")
    assert resp.status_code == 200
    assert "no-cache" in resp.headers.get("cache-control", "")


@pytest.fixture
def spa(tmp_path, monkeypatch):  # type: ignore[no-untyped-def]
    """O app com a tela em `dist`, e um arquivo de fora ao lado."""
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("a tela", encoding="utf-8")
    (dist / "favicon.ico").write_text("o ícone", encoding="utf-8")
    (dist / "assets" / "a.js").write_text("o código", encoding="utf-8")
    (tmp_path / "segredo.txt").write_text("de fora", encoding="utf-8")
    (tmp_path / "dist-outra").mkdir()
    (tmp_path / "dist-outra" / "segredo.txt").write_text("de fora", encoding="utf-8")
    monkeypatch.setenv("CLIENT_DIST", str(dist))
    return TestClient(create_app())


def _cru(app, caminho: str) -> tuple[int, str, str]:  # type: ignore[no-untyped-def]
    """O caminho como veio na rede: o cliente de teste resolveria os `..` antes de mandar."""
    pedido = app.build_request("GET", "http://testserver/")
    pedido.url = pedido.url.copy_with(raw_path=caminho.encode())
    r = app.send(pedido)
    return r.status_code, r.text, r.headers.get("cache-control", "")


@pytest.mark.parametrize("caminho", [
    "/%2Fetc%2Fhostname", "//etc/hostname", "/{fora}", "/%2F{fora}",
    "/../segredo.txt", "/%2e%2e/segredo.txt", "/..%2Fsegredo.txt", "/%2e%2e%2fsegredo.txt",
    "/x/../../segredo.txt", "/../dist-outra/segredo.txt",
    "/%252e%252e%252fsegredo.txt", "/%252Fetc%252Fhostname",
    "/..%5Csegredo.txt", "/%5C%5Cservidor%5Cpasta%5Csegredo.txt",
    "/C:%5CWindows%5Cwin.ini", "/C:/Windows/win.ini", "/C%3A%2FWindows%2Fwin.ini",
    "/%00", "/" + "a" * 300, "/volta", "/atalho.txt", "/pasta/segredo.txt",
])
def test_a_tela_so_serve_o_que_esta_na_pasta_dela(spa, tmp_path, caminho) -> None:  # type: ignore[no-untyped-def]
    dist = tmp_path / "dist"
    (dist / "atalho.txt").symlink_to(tmp_path / "segredo.txt")
    (dist / "pasta").symlink_to(tmp_path)
    (dist / "volta").symlink_to(dist / "volta")
    status, corpo, cache = _cru(spa, caminho.format(fora=tmp_path / "segredo.txt"))
    # O mesmo que um endereço que não existe: a tela, que diz isso.
    assert (status, corpo) == (200, "a tela")
    assert "no-cache" in cache


@pytest.mark.parametrize("caminho", ["/assets/..%2F..%2Fsegredo.txt", "/assets/atalho.txt"])
def test_os_assets_tambem_nao_saem_da_pasta(spa, tmp_path, caminho) -> None:  # type: ignore[no-untyped-def]
    (tmp_path / "dist" / "assets" / "atalho.txt").symlink_to(tmp_path / "segredo.txt")
    status, corpo, _ = _cru(spa, caminho)
    assert status == 404 and "de fora" not in corpo


def test_o_que_esta_na_pasta_da_tela_continua_sendo_servido(spa) -> None:  # type: ignore[no-untyped-def]
    assert _cru(spa, "/favicon.ico")[1] == "o ícone"
    assert _cru(spa, "/assets/a.js")[1] == "o código"
    assert "no-cache" in _cru(spa, "/index.html")[2]
    assert _cru(spa, "/api/nada")[0] == 404
