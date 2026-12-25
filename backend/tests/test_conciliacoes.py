"""Conciliações: fluxo completo create → job (run_conciliacao) → metrics → resultado."""

from __future__ import annotations

import genericpath
import io
import os
import zipfile
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest
from cenario import Cenario
from fastapi.testclient import TestClient

from altool.api.app import create_app
from altool.domain.avisos import ALERTA, Aviso
from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore
from altool.services import conciliacoes, versoes
from altool.services.bases import BasesService
from altool.services.conciliacoes import ConciliacaoService
from altool.services.configs import ConfigsService
from altool.services.jobs import INTERROMPIDO, process_pending_once, recuperar_interrompidos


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
    assert client.delete(f"/api/conciliacoes/{jid}").json() == {"success": True, "failedFiles": 0}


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


@pytest.fixture
def c(tmp_path, monkeypatch):  # type: ignore[no-untyped-def]
    """O service com duas bases lidas, `EXPORT_DIR` próprio e atalhos para rodar e exportar."""
    exports = tmp_path / "exports"
    monkeypatch.setenv("EXPORT_DIR", str(exports))
    store, data, bases, configs, concil, config = _setup(tmp_path)

    def rodar(nome=None, config_id=config["id"]):  # type: ignore[no-untyped-def]
        jid = concil.create_job({"configConciliacaoId": config_id, "nome": nome})["id"]
        process_pending_once(store, "jobs_conciliacao", concil.process)
        return jid

    def exportar(jid, sheets=None):  # type: ignore[no-untyped-def]
        concil.exportar(jid, sheets)
        assert process_pending_once(store, "export_jobs", concil.process_export)
        return Path(concil.export_status(jid)["arquivo_exportado"])

    def antigo(jid, caminho):  # type: ignore[no-untyped-def]
        """Como a versão anterior do app gravava: o caminho fora da pasta da conciliação."""
        caminho.parent.mkdir(parents=True, exist_ok=True)
        if not caminho.exists():
            caminho.write_bytes(b"zip antigo")
        with store.tx() as con:
            con.execute("UPDATE jobs_conciliacao SET arquivo_exportado=?, export_status='READY' "
                        "WHERE id=?", (str(caminho), jid))
        return caminho

    return SimpleNamespace(store=store, data=data, bases=bases, configs=configs, concil=concil,
                           config=config, exports=exports, tmp=tmp_path,
                           rodar=rodar, exportar=exportar, antigo=antigo)


def _valores_de_a(caminho: str) -> str:
    with zipfile.ZipFile(caminho) as zf, zipfile.ZipFile(io.BytesIO(zf.read("Base_A.xlsx"))) as x:
        return "".join(x.read(n).decode() for n in x.namelist() if n.endswith(".xml"))


def test_mesmo_nome_nao_sobrescreve(c) -> None:  # type: ignore[no-untyped-def]
    _csv(c.tmp / "outra.csv", [("K9", "777")])
    [outra] = c.bases.create_bases([{"tipo": "CONTABIL", "subtype": "x",
                                     "arquivo_caminho": str(c.tmp / "outra.csv")}])
    c.bases.enqueue_ingest(outra["id"])
    process_pending_once(c.store, "ingest_jobs", lambda r: c.bases.process_ingest(r["base_id"]))
    cfg = c.configs.create_conciliacao(
        nome="outra", base_contabil_id=outra["id"], base_fiscal_id=c.config["base_fiscal_id"],
        chaves_contabil={"CHAVE_1": ["nota"]}, chaves_fiscal={"CHAVE_1": ["nota"]},
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="valor")

    um, dois = c.rodar("Fechamento"), c.rodar("Fechamento", cfg["id"])
    assert c.exportar(um) == c.exports / str(um) / "Fechamento.zip"
    assert c.exportar(dois) == c.exports / str(dois) / "Fechamento.zip"

    a, b = c.concil.download_info(um), c.concil.download_info(dois)
    assert a["filename"] == b["filename"] == "Fechamento.zip"
    assert "K1" in _valores_de_a(a["path"]) and "K9" not in _valores_de_a(a["path"])
    assert "K9" in _valores_de_a(b["path"]) and "K1" not in _valores_de_a(b["path"])


def test_excluir_apaga_o_zip(c) -> None:  # type: ignore[no-untyped-def]
    um, dois = c.rodar("Fechamento"), c.rodar("Fechamento")
    c.exportar(um)
    zip_dois = c.exportar(dois)

    assert c.concil.delete(um) == {"success": True, "failedFiles": 0}

    assert not (c.exports / str(um)).exists()
    assert zip_dois.exists()


def test_excluir_apaga_a_pasta_mesmo_sem_caminho_gravado(c) -> None:  # type: ignore[no-untyped-def]
    """A exportação pode terminar de escrever enquanto a exclusão espera."""
    jid = c.rodar()
    (c.exports / str(jid) / "sub").mkdir(parents=True)
    (c.exports / str(jid) / "x.zip").write_text("x")
    (c.exports / str(jid) / "sub" / "y").write_text("y")

    c.concil.delete(jid)

    assert not (c.exports / str(jid)).exists() and c.exports.is_dir()


def test_excluir_nao_segue_atalho_para_fora_da_pasta(c) -> None:  # type: ignore[no-untyped-def]
    jid, outro = c.rodar(), c.rodar()
    fora = c.tmp / "fora"
    fora.mkdir()
    (fora / "contrato.pdf").write_text("x")
    pasta = c.exports / str(jid)
    pasta.mkdir(parents=True)
    try:
        (pasta / "atalho").symlink_to(fora, target_is_directory=True)
        (pasta / "solto").symlink_to(fora / "contrato.pdf")
        (c.exports / str(outro)).symlink_to(fora, target_is_directory=True)
    except OSError:
        pytest.skip("sem permissão para criar atalho")

    c.concil.delete(jid)
    c.concil.delete(outro)

    assert (fora / "contrato.pdf").exists()
    assert not pasta.exists() and not (c.exports / str(outro)).is_symlink()


def test_zip_antigo_compartilhado_fica(c) -> None:  # type: ignore[no-untyped-def]
    um, dois = c.rodar(), c.rodar()
    zip_ = c.antigo(um, c.exports / "x.zip")
    c.antigo(dois, zip_)
    assert c.concil.download_info(um)["path"] == str(zip_)  # o antigo continua baixando

    assert c.concil.delete(um) == {"success": True, "failedFiles": 0}
    assert zip_.exists() and c.concil.download_info(dois) is not None

    c.concil.delete(dois)
    assert not zip_.exists()


def test_zip_antigo_usado_por_uma_atribuicao_fica(c) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    zip_ = c.antigo(jid, c.exports / "x.zip")
    with c.store.tx() as con:
        con.execute("INSERT INTO atribuicao_runs (arquivo_exportado) VALUES (?)", (str(zip_),))

    c.concil.delete(jid)

    assert zip_.exists()


@pytest.mark.parametrize("caminho", ["outro_lugar/x.zip", "exports/../outro_lugar/x.zip"])
def test_caminho_gravado_fora_de_export_dir_fica(c, caminho) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    c.exports.mkdir()
    zip_ = c.antigo(jid, c.tmp / caminho)

    assert c.concil.delete(jid) == {"success": True, "failedFiles": 0}
    assert zip_.exists()


def test_exportar_de_novo_tira_o_zip_antigo_so_quando_e_so_dela(c) -> None:  # type: ignore[no-untyped-def]
    um, dois, tres = c.rodar("x"), c.rodar("x"), c.rodar("y")
    zip_ = c.antigo(um, c.exports / "x.zip")
    c.antigo(dois, zip_)
    fora = c.antigo(tres, c.tmp / "outro_lugar" / "y.zip")

    assert c.exportar(um, ["comparativo"]) == c.exports / str(um) / "x.zip"
    assert zip_.exists()  # a outra ainda aponta para ele
    c.exportar(dois, ["comparativo"])
    assert not zip_.exists()
    c.exportar(tres, ["comparativo"])
    assert fora.exists()
    # Exportar outra vez grava por cima do próprio arquivo, que fica.
    assert c.exportar(um, ["base_a"]).exists()


def test_excluir_com_arquivo_preso(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar("preso")
    zip_ = c.exportar(jid)
    (zip_.parent / "solto").write_text("x")
    with monkeypatch.context() as m:
        _travar(m, zip_.name)
        assert c.concil.delete(jid) == {"success": True, "failedFiles": 1}

    assert c.concil.export_status(jid) is None and c.concil.resultado(jid) is None
    assert zip_.exists() and not (zip_.parent / "solto").exists()

    # O número não é reaproveitado: a próxima não oferece o que sobrou.
    novo = c.rodar("preso")
    assert novo > jid
    assert c.concil.download_info(novo) is None
    assert c.concil.export_status(novo)["arquivo_exportado"] is None


def test_zip_antigo_preso_e_contado(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    zip_ = c.antigo(jid, c.exports / "x.zip")
    with monkeypatch.context() as m:
        _travar(m, zip_.name)
        assert c.concil.delete(jid) == {"success": True, "failedFiles": 1}
    assert zip_.exists()


def test_excluida_durante_a_exportacao_nao_recria_a_pasta(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    c.concil.exportar(jid)
    meta = c.concil._sheet_meta

    def excluir_no_meio(*args):  # type: ignore[no-untyped-def]
        resultado = meta(*args)
        if c.concil.export_status(jid):
            c.concil.delete(jid)
        return resultado

    monkeypatch.setattr(c.concil, "_sheet_meta", excluir_no_meio)
    process_pending_once(c.store, "export_jobs", c.concil.process_export)

    assert not (c.exports / str(jid)).exists()


def _falhar(*_args, **_kwargs):  # type: ignore[no-untyped-def]
    raise OSError("O disco está cheio.")


def _tentar(c, jid):  # type: ignore[no-untyped-def]
    c.concil.exportar(jid, ["comparativo"])
    process_pending_once(c.store, "export_jobs", c.concil.process_export)


def test_exportacao_que_falhou_diz_o_motivo(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    assert c.concil.export_status(jid)["erro"] is None
    with monkeypatch.context() as m:
        m.setattr(conciliacoes, "export_zip", _falhar)
        _tentar(c, jid)

    resposta = TestClient(create_app(store=c.store, data=c.data)).get(f"/api/conciliacoes/{jid}/export-status")
    assert resposta.json() == {"id": jid, "export_status": "FAILED", "export_progress": None,
                               "arquivo_exportado": None, "erro": "O disco está cheio."}

    # O motivo é o da última exportação: a que está na fila e a que deu certo não têm.
    c.concil.exportar(jid, ["comparativo"])
    assert (c.concil.export_status(jid)["export_status"], c.concil.export_status(jid)["erro"]) == ("PENDING", None)
    process_pending_once(c.store, "export_jobs", c.concil.process_export)
    assert (c.concil.export_status(jid)["export_status"], c.concil.export_status(jid)["erro"]) == ("READY", None)


@pytest.mark.parametrize("onde", ["_sheet_meta", "_fotos"])
def test_exportacao_que_falha_antes_de_comecar_nao_fica_na_fila(c, monkeypatch, onde) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    zip_ = c.exportar(jid)
    if onde == "_fotos":  # só a conciliação de versão anterior monta a fotografia ao exportar
        with c.store.tx() as con:
            con.execute("UPDATE jobs_conciliacao SET fotografia=NULL")
        monkeypatch.setattr(c.concil._fotos, "montar", _falhar)
    else:
        monkeypatch.setattr(c.concil, onde, _falhar)
    _tentar(c, jid)

    assert c.concil.export_status(jid) == {
        "id": jid, "export_status": "FAILED", "export_progress": None,
        "arquivo_exportado": str(zip_), "erro": "O disco está cheio."}  # o ZIP anterior continua lá


def test_app_fechado_antes_de_a_exportacao_comecar(c) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    c.concil.exportar(jid)
    with c.store.tx() as con:
        con.execute("UPDATE export_jobs SET status='RUNNING'")
    recuperar_interrompidos(c.store)

    st = c.concil.export_status(jid)
    assert (st["export_status"], st["erro"]) == ("FAILED", INTERROMPIDO)


def test_a_falha_nunca_aparece_sem_o_motivo(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """A tela consulta o status a qualquer momento e para na primeira falha que vê."""
    jid = c.rodar()
    marcar, vistos = c.concil._set_export, []

    def marcar_e_olhar(*args):  # type: ignore[no-untyped-def]
        marcar(*args)
        st = c.concil.export_status(jid)
        vistos.append((st["export_status"], st["erro"]))

    monkeypatch.setattr(c.concil, "_set_export", marcar_e_olhar)
    monkeypatch.setattr(conciliacoes, "export_zip", _falhar)
    _tentar(c, jid)

    assert vistos == [("STARTING", None), ("FAILED", "O disco está cheio.")]


def test_nome_longo_ou_so_simbolos(c) -> None:  # type: ignore[no-untyped-def]
    longo, simbolos = c.rodar("á" * 300), c.rodar("///")
    assert c.exportar(longo).name == "a" * 80 + ".zip"
    assert c.exportar(simbolos).name == f"conciliacao_{simbolos}.zip"
    for jid in (longo, simbolos):
        assert Path(c.concil.download_info(jid)["path"]).is_file()


def test_limpeza_entra_nas_pastas(c) -> None:  # type: ignore[no-untyped-def]
    from altool.services.maintenance import MaintenanceService

    (c.exports / "1").mkdir(parents=True)
    (c.exports / "1" / "x.zip").write_text("x")
    for alheio in ("minhas/guardar", "2/dentro/guardar"):
        (c.exports / alheio).parent.mkdir(parents=True)
        (c.exports / alheio).write_text("x")

    r = MaintenanceService(c.store, c.data).cleanup_storage()

    assert (r["deletedExports"], r["failedFiles"]) == (1, 0)
    assert not (c.exports / "1").exists()
    assert (c.exports / "minhas/guardar").exists() and (c.exports / "2/dentro/guardar").exists()


def test_limpeza_nao_recursiva_nas_outras_pastas(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    from altool.services.maintenance import MaintenanceService

    for var in ("UPLOAD_DIR", "INGESTS_DIR"):
        monkeypatch.setenv(var, str(c.tmp / var))
        (c.tmp / var / "1").mkdir(parents=True)
        (c.tmp / var / "1" / "fica").write_text("x")

    MaintenanceService(c.store, c.data).cleanup_storage()

    assert (c.tmp / "UPLOAD_DIR/1/fica").exists() and (c.tmp / "INGESTS_DIR/1/fica").exists()


def test_limpeza_durante_a_exportacao_nao_a_derruba(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """A limpeza tira pasta vazia, e a da conciliação fica vazia enquanto as planilhas saem."""
    from altool.services.maintenance import MaintenanceService

    jid = c.rodar()
    marcar = c.concil._set_export

    def limpar_no_meio(job_id, status, progresso):  # type: ignore[no-untyped-def]
        marcar(job_id, status, progresso)
        if status == "EXPORT_BUILT_A":
            MaintenanceService(c.store, c.data).cleanup_storage()

    monkeypatch.setattr(c.concil, "_set_export", limpar_no_meio)

    assert c.exportar(jid).is_file()


def _negar(monkeypatch, metodo: str, nome: str, erro: type[OSError] = PermissionError) -> None:
    """Faz `Path.<metodo>` falhar para esse nome. Vale também como root, ao contrário do chmod."""
    original = getattr(Path, metodo)

    def falhar(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        if self.name == nome:
            raise erro(13, "simulado", str(self))
        return original(self, *args, **kwargs)

    monkeypatch.setattr(Path, metodo, falhar)


@pytest.mark.parametrize("com_zip_antigo", [False, True])
def test_excluir_com_a_pasta_de_exportacoes_inacessivel(tmp_path, monkeypatch, com_zip_antigo) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [["Nota", "Valor"], [1, 10]])
    b = c.base("FISCAL", [["Nota", "Valor"], [1, 10]])
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"))
    c.ingerir(a)  # a versão antiga fica só por causa da conciliação
    c.concil._avisos.registrar("conciliacao", job, [Aviso("X", ALERTA, "x", 1)])
    (tmp_path / "arquivo").write_text("x")
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "arquivo" / "exports"))
    if com_zip_antigo:
        with c.store.tx() as con:
            con.execute("UPDATE jobs_conciliacao SET arquivo_exportado=?",
                        (str(tmp_path / "arquivo" / "exports" / "x.zip"),))

    assert c.concil.delete(job) == {"success": True, "failedFiles": 0}

    assert c.concil.export_status(job) is None
    assert c.concil._avisos.listar("conciliacao", job) == []
    with c.data.use() as con:
        assert set(versoes._tabelas(con, a)) == {f"base_{a}_v2"}


def test_zip_antigo_inacessivel_e_contado_na_exclusao(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    zip_ = c.antigo(jid, c.exports / "x.zip")
    _negar(monkeypatch, "resolve", zip_.name)

    assert c.concil.delete(jid) == {"success": True, "failedFiles": 1}

    assert c.concil.export_status(jid) is None and zip_.exists()


def test_zip_antigo_inacessivel_nao_derruba_a_exportacao(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar("novo")
    zip_ = c.antigo(jid, c.exports / "x.zip")
    with monkeypatch.context() as m:
        _negar(m, "resolve", zip_.name)
        assert c.exportar(jid, ["comparativo"]).name == "novo.zip"

    assert c.concil.export_status(jid)["export_status"] == "READY"
    assert c.store.query_one("SELECT status FROM export_jobs")["status"] == "DONE"
    assert zip_.exists()


@pytest.mark.parametrize("erro,falhas", [(PermissionError, 1), (FileNotFoundError, 0)])
def test_pasta_ilegivel_nao_para_a_limpeza(c, monkeypatch, caplog, erro, falhas) -> None:  # type: ignore[no-untyped-def]
    from altool.services.maintenance import MaintenanceService

    for pasta in ("1", "2"):
        (c.exports / pasta).mkdir(parents=True)
        (c.exports / pasta / "x.zip").write_text("x")
    _negar(monkeypatch, "iterdir", "1", erro)

    r = MaintenanceService(c.store, c.data).cleanup()

    assert (r["deletedExports"], r["failedFiles"]) == (1, falhas)
    assert not (c.exports / "2").exists() and r["deletedBases"] == 2
    assert ("simulado" in caplog.text) == bool(falhas)


def test_arquivo_que_ja_sumiu_nao_conta_como_falha(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """Uma limpeza e uma exclusão juntas: o outro lado apagou primeiro."""
    from altool.services.maintenance import MaintenanceService

    jid, antiga = c.rodar(), c.rodar()
    c.exportar(jid)
    c.antigo(antiga, c.exports / "x.zip")
    (c.exports / "solto").write_text("x")
    apagar = Path.unlink

    def chegar_tarde(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        if os.path.lexists(self):
            os.remove(self)
        return apagar(self, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", chegar_tarde)

    assert c.concil.delete(jid)["failedFiles"] == 0
    assert c.concil.delete(antiga)["failedFiles"] == 0
    (c.exports / "7").mkdir()
    (c.exports / "7" / "x.zip").write_text("x")
    (c.exports / "solto").write_text("x")
    assert MaintenanceService(c.store, c.data).cleanup_storage()["failedFiles"] == 0


def test_falha_na_pasta_da_conciliacao_vai_para_o_log(c, monkeypatch, caplog) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar("preso")
    zip_ = c.exportar(jid)
    _travar(monkeypatch, zip_.name)

    c.concil.delete(jid)

    assert str(zip_) in caplog.text and "em uso" in caplog.text


def _negar_stat(monkeypatch, caminho: Path, erro: type[OSError] = PermissionError) -> None:
    """O sistema recusa olhar o arquivo. No 3.12 `Path.exists` levanta; no 3.14 diz que não há."""
    original = os.stat

    def stat(alvo, *args, **kwargs):  # type: ignore[no-untyped-def]
        if str(alvo) == str(caminho):
            raise erro(5, "simulado", str(alvo))  # 5 (EIO): `OSError(13)` viraria PermissionError
        return original(alvo, *args, **kwargs)

    monkeypatch.setattr(os, "stat", stat)
    # No Windows, `os.path.exists` pergunta direto ao sistema, sem passar pelo `os.stat`.
    monkeypatch.setattr(os.path, "exists", genericpath.exists)


@pytest.mark.parametrize("erro,esquece", [
    (PermissionError, False), (OSError, False), (FileNotFoundError, True), (NotADirectoryError, True)])
def test_limpeza_so_esquece_o_zip_que_sumiu(c, monkeypatch, erro, esquece) -> None:  # type: ignore[no-untyped-def]
    from altool.services.maintenance import MaintenanceService

    jid = c.rodar()
    zip_ = c.exportar(jid)
    with monkeypatch.context() as m:
        _negar(m, "iterdir", str(jid))
        _negar_stat(m, zip_, erro)
        r = MaintenanceService(c.store, c.data).cleanup_storage()

    assert r["failedFiles"] == 1 and zip_.exists()
    gravado = c.concil.export_status(jid)["arquivo_exportado"]
    assert gravado == (None if esquece else str(zip_))


def test_zip_que_nao_se_deixa_ver_nao_quebra_o_download(c, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    jid = c.rodar()
    zip_ = c.exportar(jid)
    _negar(monkeypatch, "exists", zip_.name)  # o que o `Path.exists` do 3.12 faz
    _negar_stat(monkeypatch, zip_)

    assert c.concil.download_info(jid) is None
    assert c.concil.exportar(jid)[0] == 202


@pytest.mark.parametrize("quando", ["esperando a trava", "ao terminar"])
def test_excluida_assim_que_saiu_da_fila_nao_deixa_nada(c, monkeypatch, quando) -> None:  # type: ignore[no-untyped-def]
    config = c.store.query_one("SELECT id FROM configs_conciliacao")["id"]
    jid = c.concil.create_job({"configConciliacaoId": config})["id"]
    original = c.data.use
    entradas = 0

    @contextmanager
    def use():  # type: ignore[no-untyped-def]
        nonlocal entradas
        entradas += 1
        primeira = entradas == 1
        if primeira and quando == "esperando a trava":
            c.concil.delete(jid)
        with original() as con:
            yield con
        if primeira and quando == "ao terminar":
            c.concil.delete(jid)

    monkeypatch.setattr(c.data, "use", use)
    assert process_pending_once(c.store, "jobs_conciliacao", c.concil.process)

    assert c.store.query_one("SELECT 1 FROM jobs_conciliacao") is None
    assert c.store.query_all("SELECT * FROM avisos WHERE escopo='conciliacao'") == []
    with original() as con:
        tabelas = [t for (t,) in con.execute("SELECT table_name FROM information_schema.tables").fetchall()]
    assert [t for t in tabelas if t.startswith("conciliacao_")] == []
