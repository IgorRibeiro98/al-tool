"""Bases: service (CRUD + ingest via job) e HTTP (upload multipart + polling)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore
from altool.services.bases import BasesService
from altool.services.jobs import enqueue_ingest, get_ingest_job, process_pending_once

FX = Path(__file__).resolve().parent / "fixtures"


def _svc():  # type: ignore[no-untyped-def]
    store = MetadataStore(":memory:")
    store.bootstrap()
    data = DuckDBStore(None)
    return store, data, BasesService(store, data)


# ------------------------------------------------------------------ service


def test_create_e_get() -> None:
    store, _data, svc = _svc()
    [base] = svc.create_bases([{
        "tipo": "CONTABIL", "subtype": "razao", "nome": "Razão",
        "arquivo_caminho": str(FX / "sample.csv"),
        "header_linha_inicial": 1, "header_coluna_inicial": 1,
    }])
    assert base["tipo"] == "CONTABIL"
    # v2 não tem etapa de conversão separada — nasce READY (libera o botão "Ingerir" no front).
    assert base["conversion_status"] == "READY"
    assert base["ingest_in_progress"] is False
    assert base["rowCount"] is None  # ainda não ingerida


def test_ingest_via_job_popula_colunas_e_preview() -> None:
    store, _data, svc = _svc()
    [base] = svc.create_bases([{
        "tipo": "CONTABIL", "subtype": "razao",
        "arquivo_caminho": str(FX / "sample.csv"),
    }])
    bid = base["id"]

    # enfileira + processa (síncrono, determinístico)
    r = svc.enqueue_ingest(bid)
    assert r["status"] == "PENDING"
    assert process_pending_once(store, "ingest_jobs", lambda r: svc.process_ingest(r["base_id"])) is True
    assert get_ingest_job(store, r["jobId"])["status"] == "DONE"

    # base agora READY com rowCount
    base = svc.get_base(bid)
    assert base["conversion_status"] == "READY"
    assert base["tabela_sqlite"] == f"base_{bid}_v1"
    assert base["rowCount"] == 3
    assert base["ingest_status"] == "DONE"

    # colunas sanitizadas + excel_name original
    cols = svc.get_columns(bid)
    assert [c["sqlite_name"] for c in cols] == ["empresa", "nota_fiscal", "valor_cont_bil"]
    assert cols[2]["excel_name"] == "Valor Contábil"

    # preview
    prev = svc.preview(bid)
    assert prev["columns"] == ["empresa", "nota_fiscal", "valor_cont_bil"]
    assert len(prev["rows"]) == 3
    assert prev["rows"][0]["empresa"] == "TBRA"


def test_ingest_falha_marca_job_failed() -> None:
    store, _data, svc = _svc()
    [base] = svc.create_bases([{
        "tipo": "CONTABIL", "subtype": "x",
        "arquivo_caminho": str(FX / "inexistente.csv"),
    }])
    r = svc.enqueue_ingest(base["id"])
    process_pending_once(store, "ingest_jobs", lambda r: svc.process_ingest(r["base_id"]))
    assert get_ingest_job(store, r["jobId"])["status"] == "FAILED"


def test_delete_remove_base_e_tabela() -> None:
    store, data, svc = _svc()
    [base] = svc.create_bases([{
        "tipo": "CONTABIL", "subtype": "x",
        "arquivo_caminho": str(FX / "sample.csv"),
    }])
    bid = base["id"]
    enqueue_ingest(store, bid)
    process_pending_once(store, "ingest_jobs", lambda r: svc.process_ingest(r["base_id"]))
    assert svc.delete_base(bid) == {"success": True}
    assert svc.get_base(bid) is None
    with data.use() as con:
        exists = con.execute(
            "SELECT 1 FROM information_schema.tables WHERE table_name = ?", (f"base_{bid}_v1",)
        ).fetchone()
    assert exists is None


# ------------------------------------------------------------------ HTTP


def test_http_upload_ingest_poll(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    store = MetadataStore(":memory:")
    store.bootstrap()
    app = create_app(store=store, data=DuckDBStore(None))
    client = TestClient(app)
    svc: BasesService = app.state.bases

    # lista vazia
    assert client.get("/api/bases").json() == {
        "data": [], "page": 1, "pageSize": 20, "total": 0, "totalPages": 0
    }

    # upload multipart
    with (FX / "sample.csv").open("rb") as f:
        resp = client.post(
            "/api/bases",
            files={"arquivo": ("sample.csv", f, "text/csv")},
            data={"tipo": "CONTABIL", "subtype": "razao", "periodo": "2025_12"},
        )
    assert resp.status_code == 201
    base = resp.json()["data"][0]
    bid = base["id"]
    assert base["conversion_status"] == "READY"

    # ingest → 202
    resp = client.post(f"/api/bases/{bid}/ingest")
    assert resp.status_code == 202
    assert resp.json()["status"] == "PENDING"

    # processa (o worker faria isso; aqui síncrono) e faz o "polling"
    process_pending_once(store, "ingest_jobs", lambda r: svc.process_ingest(r["base_id"]))
    got = client.get(f"/api/bases/{bid}").json()
    assert got["conversion_status"] == "READY"
    assert got["rowCount"] == 3

    cols = client.get(f"/api/bases/{bid}/columns").json()["data"]
    assert len(cols) == 3
    prev = client.get(f"/api/bases/{bid}/preview").json()
    assert prev["columns"] == ["empresa", "nota_fiscal", "valor_cont_bil"]

    assert client.get("/api/bases/99999").status_code == 404
    assert client.delete(f"/api/bases/{bid}").json() == {"success": True}


def _http(monkeypatch, tmp_path):  # type: ignore[no-untyped-def]
    updir = tmp_path / "uploads"
    monkeypatch.setenv("UPLOAD_DIR", str(updir))
    store = MetadataStore(":memory:")
    store.bootstrap()
    return TestClient(create_app(store=store, data=DuckDBStore(None))), updir


def test_http_upload_em_lote_usa_os_campos_de_cada_arquivo(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    client, _updir = _http(monkeypatch, tmp_path)
    csv = (FX / "sample.csv").read_bytes()
    resp = client.post(
        "/api/bases",
        files=[("arquivo", ("razao.csv", csv)), ("arquivo", ("livro.csv", csv))],
        data={
            "tipo": ["CONTABIL", "FISCAL"], "nome": ["Razão", "Livro"],
            "subtype": ["razao", "livro"], "periodo": ["11/2025", "12/2025"],
            "header_linha_inicial": ["3", "1"], "header_coluna_inicial": ["2", "1"],
            "reference_base_id": ["7", ""],
        },
    )
    assert resp.status_code == 201
    campos = ("tipo", "nome", "subtype", "periodo", "header_linha_inicial",
              "header_coluna_inicial", "reference_base_id")
    assert [tuple(b[c] for c in campos) for b in resp.json()["data"]] == [
        ("CONTABIL", "Razão", "razao", "11/2025", 3, 2, 7),
        ("FISCAL", "Livro", "livro", "12/2025", 1, 1, None),
    ]


def test_http_upload_subtipo_e_opcional(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    client, _updir = _http(monkeypatch, tmp_path)
    csv = (FX / "sample.csv").read_bytes()
    # A tela envia string vazia quando o usuário não escolhe subtipo.
    resp = client.post("/api/bases", files={"arquivo": ("a.csv", csv)},
                       data={"tipo": "CONTABIL", "nome": "Razão", "subtype": ""})
    assert resp.status_code == 201
    assert resp.json()["data"][0]["subtype"] is None


def test_http_upload_invalido_explica_o_erro_e_nao_grava_nada(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    client, updir = _http(monkeypatch, tmp_path)
    csv = (FX / "sample.csv").read_bytes()
    arquivos = [("arquivo", ("razao.csv", csv)), ("arquivo", ("livro.csv", csv))]
    for ruim in ({"tipo": ["CONTABIL", ""]}, {"tipo": ["CONTABIL", "FISCAL"],
                                              "header_linha_inicial": ["1", "x"]}):
        resp = client.post("/api/bases", files=arquivos, data=ruim)
        assert resp.status_code == 400
        assert "livro.csv" in resp.json()["error"]
    assert client.get("/api/bases").json()["total"] == 0
    assert not updir.exists() or list(updir.iterdir()) == []


def test_delete_remove_o_arquivo_enviado(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    client, updir = _http(monkeypatch, tmp_path)
    resp = client.post("/api/bases", files={"arquivo": ("a.csv", b"nota\n1\n")},
                       data={"tipo": "CONTABIL", "subtype": "x"})
    assert len(list(updir.iterdir())) == 1
    client.delete(f"/api/bases/{resp.json()['data'][0]['id']}")
    assert list(updir.iterdir()) == []


def test_delete_preserva_arquivo_fora_da_pasta_de_uploads(monkeypatch, tmp_path) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    _store, _data, svc = _svc()
    original = tmp_path / "planilha_do_usuario.csv"
    original.write_text("nota\n1\n", encoding="utf-8")
    [base] = svc.create_bases([{"tipo": "CONTABIL", "arquivo_caminho": str(original)}])
    svc.delete_base(base["id"])
    assert original.exists()
