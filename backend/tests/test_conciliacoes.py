"""Conciliações: fluxo completo create → job (run_conciliacao) → metrics → resultado."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore
from altool.services.bases import BasesService
from altool.services.conciliacoes import ConciliacaoService
from altool.services.configs import ConfigsService
from altool.services.jobs import process_pending_once


def _csv(path: Path, rows: list[tuple[str, str]]) -> None:
    path.write_text("nota,valor\n" + "\n".join(f"{a},{b}" for a, b in rows), encoding="utf-8")


def _setup(tmp_path):  # type: ignore[no-untyped-def]
    store = MetadataStore(":memory:")
    store.bootstrap()
    data = DuckDBStore(None)
    bases = BasesService(store, data)
    configs = ConfigsService(store)
    concil = ConciliacaoService(store, data, configs)

    _csv(tmp_path / "contabil.csv", [("K1", "1000"), ("K2", "500")])
    _csv(tmp_path / "fiscal.csv", [("K1", "1000"), ("K3", "300")])

    [ba] = bases.create_bases([{"tipo": "CONTABIL", "subtype": "x",
                                "arquivo_caminho": str(tmp_path / "contabil.csv")}])
    [bb] = bases.create_bases([{"tipo": "FISCAL", "subtype": "x",
                                "arquivo_caminho": str(tmp_path / "fiscal.csv")}])
    for bid in (ba["id"], bb["id"]):
        bases.enqueue_ingest(bid)
        process_pending_once(store, "ingest_jobs", lambda r: bases.process_ingest(r["base_id"]))

    config = configs.create_conciliacao(
        nome="cfg", base_contabil_id=ba["id"], base_fiscal_id=bb["id"],
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor",
    )
    return store, data, bases, configs, concil, config


def test_fluxo_completo_service(tmp_path) -> None:  # type: ignore[no-untyped-def]
    store, _data, _bases, _configs, concil, config = _setup(tmp_path)

    job = concil.create_job({"configConciliacaoId": config["id"], "nome": "j1"})
    assert job["status"] == "PENDING"
    assert job["pipeline_stage"] == "queued"

    assert process_pending_once(store, "jobs_conciliacao", concil.process) is True

    res = concil.get_with_metrics(job["id"])
    assert res["job"]["status"] == "DONE"
    assert res["job"]["pipeline_stage"] == "done"
    m = res["metrics"]
    assert m["totalRows"] == 4  # A(K1),A(K2),B(K1),B(K3)
    by_status = {r["status"]: r["count"] for r in m["byStatus"]}
    assert by_status["01_Conciliado"] == 2
    assert by_status["03_Não Encontrado"] == 2

    # resultado paginado + keys
    r = concil.resultado(job["id"])
    assert r["total"] == 4
    assert r["keys"] == ["CHAVE_1"]
    # filtro por status
    conc = concil.resultado(job["id"], status="01_Conciliado")
    assert conc["total"] == 2


def test_worker_background_drena_fila(tmp_path) -> None:  # type: ignore[no-untyped-def]
    import time

    from altool.services.jobs import JobWorker

    store, _data, _bases, _configs, concil, config = _setup(tmp_path)
    worker = JobWorker(store, [("jobs_conciliacao", concil.process)], poll_interval=0.05)
    worker.start()
    try:
        job = concil.create_job({"configConciliacaoId": config["id"]})
        for _ in range(100):  # espera o worker processar (bounded ~5s)
            if concil.get_with_metrics(job["id"])["job"]["status"] == "DONE":
                break
            time.sleep(0.05)
        assert concil.get_with_metrics(job["id"])["job"]["status"] == "DONE"
    finally:
        worker.stop()


def test_export_e_download_service(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    store, _data, _bases, _configs, concil, config = _setup(tmp_path)
    job = concil.create_job({"configConciliacaoId": config["id"]})

    # 409 antes de concluir
    assert concil.exportar(job["id"])[0] == 409

    process_pending_once(store, "jobs_conciliacao", concil.process)

    # 202 dispara o export
    code, payload = concil.exportar(job["id"])
    assert code == 202 and payload["status"] == "export_started"

    # worker de export gera o arquivo
    assert process_pending_once(store, "export_jobs", concil.process_export) is True
    st = concil.export_status(job["id"])
    assert st["export_status"] == "READY"
    assert Path(st["arquivo_exportado"]).exists()

    # Export robusto da v1: ZIP com Base_A/Base_B/Base_Comparativo.
    info = concil.download_info(job["id"])
    assert info["media_type"] == "application/zip"
    assert info["filename"] == f"conciliacao_{job['id']}.zip"
    import zipfile
    with zipfile.ZipFile(info["path"]) as zf:
        assert set(zf.namelist()) == {"Base_A.xlsx", "Base_B.xlsx", "Base_Comparativo.xlsx"}

    # já existe → 200 { path, filename }
    code, payload = concil.exportar(job["id"])
    assert code == 200 and payload["filename"].endswith(".zip")


def test_export_selecao_de_planilhas(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """Usuário escolhe quais planilhas exportar; a seleção é persistida e honrada."""
    import zipfile

    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    store, _data, _bases, _configs, concil, config = _setup(tmp_path)
    job = concil.create_job({"configConciliacaoId": config["id"]})
    process_pending_once(store, "jobs_conciliacao", concil.process)

    # seleção explícita → 202 (regenera mesmo que já exista) + eco da seleção normalizada
    code, payload = concil.exportar(job["id"], ["comparativo"])
    assert code == 202 and payload["sheets"] == ["comparativo"]

    assert process_pending_once(store, "export_jobs", concil.process_export) is True
    info = concil.download_info(job["id"])
    with zipfile.ZipFile(info["path"]) as zf:
        assert zf.namelist() == ["Base_Comparativo.xlsx"]


def test_export_download_http(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))
    store = MetadataStore(":memory:")
    store.bootstrap()
    app = create_app(store=store, data=DuckDBStore(None))
    client = TestClient(app)
    bases: BasesService = app.state.bases
    configs: ConfigsService = app.state.configs
    concil: ConciliacaoService = app.state.conciliacoes

    _csv(tmp_path / "c.csv", [("K1", "1000")])
    _csv(tmp_path / "f.csv", [("K1", "1000")])
    [ba] = bases.create_bases([{"tipo": "CONTABIL", "subtype": "x", "arquivo_caminho": str(tmp_path / "c.csv")}])
    [bb] = bases.create_bases([{"tipo": "FISCAL", "subtype": "x", "arquivo_caminho": str(tmp_path / "f.csv")}])
    for bid in (ba["id"], bb["id"]):
        bases.enqueue_ingest(bid)
        process_pending_once(store, "ingest_jobs", lambda r: bases.process_ingest(r["base_id"]))
    cfg = configs.create_conciliacao(
        nome="c", base_contabil_id=ba["id"], base_fiscal_id=bb["id"],
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor",
    )
    jid = client.post("/api/conciliacoes", json={"configConciliacaoId": cfg["id"]}).json()["id"]
    process_pending_once(store, "jobs_conciliacao", concil.process)

    # exportar → 202
    resp = client.post(f"/api/conciliacoes/{jid}/exportar")
    assert resp.status_code == 202 and resp.json()["status"] == "export_started"

    process_pending_once(store, "export_jobs", concil.process_export)

    # export-status → READY
    st = client.get(f"/api/conciliacoes/{jid}/export-status").json()
    assert st["export_status"] == "READY"

    # download → stream do ZIP (Base_A/Base_B/Base_Comparativo)
    dl = client.get(f"/api/conciliacoes/{jid}/download")
    assert dl.status_code == 200
    assert dl.headers["content-type"] == "application/zip"
    assert len(dl.content) > 0  # bytes do arquivo


def test_config_invalida_400(tmp_path) -> None:  # type: ignore[no-untyped-def]
    _s, _d, _b, _c, concil, _cfg = _setup(tmp_path)
    try:
        concil.create_job({"configConciliacaoId": 99999})
        raise AssertionError("deveria falhar")
    except ValueError as e:
        assert "não existe mais" in str(e)


def test_http(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "up"))
    store = MetadataStore(":memory:")
    store.bootstrap()
    app = create_app(store=store, data=DuckDBStore(None))
    client = TestClient(app)
    bases: BasesService = app.state.bases
    configs: ConfigsService = app.state.configs
    concil: ConciliacaoService = app.state.conciliacoes

    _csv(tmp_path / "c.csv", [("K1", "1000"), ("K2", "500")])
    _csv(tmp_path / "f.csv", [("K1", "1000"), ("K3", "300")])
    [ba] = bases.create_bases([{"tipo": "CONTABIL", "subtype": "x", "arquivo_caminho": str(tmp_path / "c.csv")}])
    [bb] = bases.create_bases([{"tipo": "FISCAL", "subtype": "x", "arquivo_caminho": str(tmp_path / "f.csv")}])
    for bid in (ba["id"], bb["id"]):
        bases.enqueue_ingest(bid)
        process_pending_once(store, "ingest_jobs", lambda r: bases.process_ingest(r["base_id"]))
    cfg = configs.create_conciliacao(
        nome="c", base_contabil_id=ba["id"], base_fiscal_id=bb["id"],
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor",
    )

    # POST cria job (201)
    resp = client.post("/api/conciliacoes", json={"configConciliacaoId": cfg["id"]})
    assert resp.status_code == 201
    jid = resp.json()["id"]

    # processa e faz polling
    process_pending_once(store, "jobs_conciliacao", concil.process)
    detail = client.get(f"/api/conciliacoes/{jid}").json()
    assert detail["job"]["status"] == "DONE"
    assert detail["metrics"]["totalRows"] == 4

    resultado = client.get(f"/api/conciliacoes/{jid}/resultado").json()
    assert resultado["total"] == 4 and resultado["keys"] == ["CHAVE_1"]

    assert client.get("/api/conciliacoes").json()["total"] == 1
    assert client.get("/api/conciliacoes/99999").status_code == 404
    assert client.delete(f"/api/conciliacoes/{jid}").json() == {"success": True}


def test_resultado_informa_a_chave_que_casou(tmp_path) -> None:  # type: ignore[no-untyped-def]
    store, _data, _bases, _configs, concil, config = _setup(tmp_path)
    job = concil.create_job({"configConciliacaoId": config["id"]})
    process_pending_once(store, "jobs_conciliacao", concil.process)
    linhas = concil.resultado(job["id"])["data"]
    # K1 casou pela CHAVE_1; K2 e K3 não casaram (mesma regra da coluna `chave` do ZIP).
    assert {(r["CHAVE_1"], r["chave"]) for r in linhas} == {
        ("K1", "CHAVE_1"), ("K2", None), ("K3", None),
    }


def test_limpeza_completa_remove_bases_conciliacoes_e_atribuicoes(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    from altool.services.atribuicoes import AtribuicaoService
    from altool.services.keys import KeysService
    from altool.services.maintenance import MaintenanceService

    for var in ("UPLOAD_DIR", "EXPORT_DIR", "INGESTS_DIR"):
        monkeypatch.setenv(var, str(tmp_path / var))
    store, data, bases, configs, concil, config = _setup(tmp_path)
    job = concil.create_job({"configConciliacaoId": config["id"]})
    process_pending_once(store, "jobs_conciliacao", concil.process)
    concil.exportar(job["id"])
    keys = KeysService(store)
    ck = keys.create_key(nome="c", base_tipo="CONTABIL", base_subtipo=None, columns=["nota"])
    fk = keys.create_key(nome="f", base_tipo="FISCAL", base_subtipo=None, columns=["nota"])
    pair = keys.create_pair(nome="p", contabil_key_id=ck["id"], fiscal_key_id=fk["id"])
    atrib = AtribuicaoService(store, data, keys)
    atrib.create_run({"baseOrigemId": config["base_contabil_id"],
                      "baseDestinoId": config["base_fiscal_id"], "selectedColumns": ["valor"],
                      "keysPairs": [{"keysPairId": pair["id"]}]})

    r = MaintenanceService(store, data).cleanup()

    assert (r["deletedBases"], r["deletedJobs"], r["deletedRuns"]) == (2, 1, 1)
    assert bases.list_bases()["total"] == 0
    assert concil.list_jobs()["total"] == 0
    assert atrib.list_runs()["total"] == 0
    # Nada fica apontando para o que sumiu, nem na fila nem no DuckDB.
    for tabela in ("base_columns", "ingest_jobs", "export_jobs", "atribuicao_run_keys"):
        assert store.query_one(f"SELECT count(*) c FROM {tabela}")["c"] == 0, tabela
    with data.use() as con:
        assert con.execute("SELECT count(*) FROM information_schema.tables "
                           "WHERE table_name SIMILAR TO '(base|conciliacao_result)_.*'").fetchone()[0] == 0
    # Configurações e chaves são preservadas, como na v1.
    assert configs.get_conciliacao(config["id"]) is not None
    assert keys.get_key(ck["id"]) is not None


def test_apagar_so_os_arquivos_libera_nova_exportacao(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    from altool.services.atribuicoes import AtribuicaoService
    from altool.services.keys import KeysService
    from altool.services.maintenance import MaintenanceService

    for var in ("UPLOAD_DIR", "EXPORT_DIR", "INGESTS_DIR"):
        monkeypatch.setenv(var, str(tmp_path / var))
    store, data, bases, _configs, concil, config = _setup(tmp_path)
    job = concil.create_job({"configConciliacaoId": config["id"]})
    process_pending_once(store, "jobs_conciliacao", concil.process)
    concil.exportar(job["id"])
    process_pending_once(store, "export_jobs", concil.process_export)
    zip_antigo = Path(concil.export_status(job["id"])["arquivo_exportado"])
    keys = KeysService(store)
    ck = keys.create_key(nome="c", base_tipo="CONTABIL", base_subtipo=None, columns=["nota"])
    fk = keys.create_key(nome="f", base_tipo="FISCAL", base_subtipo=None, columns=["nota"])
    pair = keys.create_pair(nome="p", contabil_key_id=ck["id"], fiscal_key_id=fk["id"])
    atrib = AtribuicaoService(store, data, keys)
    run = atrib.create_run({"baseOrigemId": config["base_contabil_id"],
                            "baseDestinoId": config["base_fiscal_id"], "selectedColumns": ["valor"],
                            "keysPairs": [{"keysPairId": pair["id"]}]})
    with store.tx() as con:
        con.execute("UPDATE atribuicao_runs SET arquivo_exportado='x.xlsx', export_status='READY'")

    MaintenanceService(store, data).cleanup_storage()

    assert not zip_antigo.exists()
    for tabela, id_ in (("jobs_conciliacao", job["id"]), ("atribuicao_runs", run["id"])):
        linha = store.query_one(f"SELECT arquivo_exportado, export_status FROM {tabela} WHERE id = ?", (id_,))
        assert (linha["arquivo_exportado"], linha["export_status"]) == (None, None), tabela
    # O resultado continua, e dá para exportar de novo.
    assert bases.list_bases()["total"] == 2
    assert concil.resultado(job["id"])["data"]
    assert concil.exportar(job["id"])[0] == 202
    assert process_pending_once(store, "export_jobs", concil.process_export) is True
    assert Path(concil.export_status(job["id"])["arquivo_exportado"]).exists()


def _pastas_e_zip(tmp_path, monkeypatch):  # type: ignore[no-untyped-def]
    """Uma conciliação já exportada, com as pastas do app em `tmp_path`."""
    from altool.services.maintenance import MaintenanceService

    for var in ("UPLOAD_DIR", "EXPORT_DIR", "INGESTS_DIR"):
        (tmp_path / var).mkdir()
        monkeypatch.setenv(var, str(tmp_path / var))
    store, data, bases, _configs, concil, config = _setup(tmp_path)
    job = concil.create_job({"configConciliacaoId": config["id"]})
    process_pending_once(store, "jobs_conciliacao", concil.process)
    concil.exportar(job["id"])
    process_pending_once(store, "export_jobs", concil.process_export)
    zip_ = Path(concil.export_status(job["id"])["arquivo_exportado"])
    return MaintenanceService(store, data), store, bases, concil, job["id"], zip_


def _travar(monkeypatch, *nomes: str):  # type: ignore[no-untyped-def]
    """Faz o sistema recusar apagar esses arquivos, como o Windows com um arquivo aberto."""
    apagar = Path.unlink

    def unlink(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        if self.name in nomes:
            raise PermissionError(13, "em uso", str(self))
        return apagar(self, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", unlink)


def test_limpeza_conta_o_que_nao_conseguiu_apagar(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    svc, _store, _bases, concil, jid, zip_ = _pastas_e_zip(tmp_path, monkeypatch)
    presa = tmp_path / "UPLOAD_DIR" / "presa.xlsx"
    solta = tmp_path / "UPLOAD_DIR" / "solta.xlsx"
    presa.write_text("x")
    solta.write_text("x")
    with monkeypatch.context() as m:
        _travar(m, presa.name, zip_.name)
        r = svc.cleanup_storage()

    assert (r["deletedUploads"], r["deletedExports"], r["failedFiles"]) == (1, 0, 2)
    assert presa.exists() and zip_.exists() and not solta.exists()
    # O ZIP continua no disco: a conciliação não pode esquecer dele.
    assert concil.export_status(jid)["export_status"] == "READY"
    assert concil.download_info(jid)["path"] == str(zip_)

    r = svc.cleanup_storage()  # arquivo fechado, nova tentativa
    assert (r["deletedUploads"], r["deletedExports"], r["failedFiles"]) == (1, 1, 0)
    assert not presa.exists() and not zip_.exists()
    assert concil.export_status(jid)["export_status"] is None
    assert concil.export_status(jid)["arquivo_exportado"] is None


def test_limpeza_completa_conta_os_arquivos_que_ficaram(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    svc, _store, bases, concil, _jid, zip_ = _pastas_e_zip(tmp_path, monkeypatch)
    with monkeypatch.context() as m:
        _travar(m, zip_.name)
        r = svc.cleanup()

    assert (r["deletedJobs"], r["deletedBases"], r["failedFiles"]) == (1, 2, 1)
    assert bases.list_bases()["total"] == 0 and concil.list_jobs()["total"] == 0
    assert zip_.exists()

    assert svc.cleanup()["failedFiles"] == 0
    assert not zip_.exists()


def test_limpeza_nao_mexe_na_exportacao_em_andamento(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    svc, store, _bases, concil, jid, zip_ = _pastas_e_zip(tmp_path, monkeypatch)
    # Exportar de novo, escolhendo planilhas: na fila, com o arquivo anterior ainda gravado.
    assert concil.exportar(jid, ["comparativo"])[0] == 202
    svc.cleanup_storage()
    st = concil.export_status(jid)
    assert (st["export_status"], st["arquivo_exportado"]) == ("PENDING", None)

    svc.cleanup_storage()  # agora sem arquivo nenhum
    assert concil.export_status(jid)["export_status"] == "PENDING"

    assert process_pending_once(store, "export_jobs", concil.process_export) is True
    assert concil.export_status(jid)["export_status"] == "READY"
    assert zip_.exists()
