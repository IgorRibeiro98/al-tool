"""Contrato mínimo da API (Fase 0): /health responde e valida via Pydantic."""

from __future__ import annotations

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
