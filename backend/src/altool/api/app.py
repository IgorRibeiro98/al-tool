"""FastAPI app da v2 — espelha o contrato REST da v1 (frontend React congelado).

Rotas sob `/api` (via routers); `/health` e `/api/diagnostics/env` fora do padrão, como na v1.
Storage híbrido: MetadataStore (SQLite) para metadados; DuckDBStore para dados pesados.
"""

from __future__ import annotations

import logging
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

import duckdb
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .. import __version__
from ..engine.data_store import DuckDBStore, default_data_store
from ..engine.db import duckdb_version
from ..metadata.store import MetadataStore, default_store
from ..services import retroativo
from ..services.atribuicoes import AtribuicaoService
from ..services.avisos import AvisosService
from ..services.bases import BasesService
from ..services.buscas import Buscas
from ..services.conciliacoes import ConciliacaoService
from ..services.configs import ConfigsService
from ..services.jobs import SEM_MEMORIA, JobWorker, recuperar_interrompidos
from ..services.keys import KeysService
from ..services.licensing import LicensingService
from ..services.maintenance import MaintenanceService
from ..services.sugestao_de_regra import SugestaoDeRegra
from .routers.atribuicoes import router as atribuicoes_router
from .routers.bases import router as bases_router
from .routers.conciliacoes import router as conciliacoes_router
from .routers.configs import ALL_CONFIG_ROUTERS
from .routers.debug import router as debug_router
from .routers.keys import keys_pairs_router, keys_router
from .routers.license import router as license_router
from .routers.maintenance import router as maintenance_router
from .routers.nomes_de_coluna import router as nomes_de_coluna_router
from .routers.sugestao_de_regra import router as sugestao_de_regra_router


def create_app(store: MetadataStore | None = None, data: DuckDBStore | None = None) -> FastAPI:
    store = store or default_store()
    store.bootstrap()
    recuperar_interrompidos(store)
    data = data or default_data_store()

    bases = BasesService(store, data)
    keys = KeysService(store)
    configs = ConfigsService(store, keys)
    conciliacoes = ConciliacaoService(store, data, configs)
    atribuicoes = AtribuicaoService(store, data, keys)
    maintenance = MaintenanceService(store, data)
    sugestao = SugestaoDeRegra(store, data, keys, configs)
    buscas = Buscas(store, data, sugestao)
    worker = JobWorker(store, [
        ("ingest_jobs", lambda row: bases.process_ingest(int(row["base_id"]))),
        ("jobs_conciliacao", conciliacoes.process),
        ("export_jobs", conciliacoes.process_export),
        ("atribuicao_runs", atribuicoes.process),
        ("atribuicao_export_jobs", atribuicoes.process_export),
        ("derived_column_jobs", bases.process_derived),
    ])

    @asynccontextmanager
    async def lifespan(_app: FastAPI):  # type: ignore[no-untyped-def]
        worker.start()
        fechando = threading.Event()
        antigos = threading.Thread(
            target=_preencher_contagens, args=(store, data, fechando), name="retroativo",
            daemon=True)
        antigos.start()
        try:
            yield
        finally:
            fechando.set()
            buscas.parar()
            antigos.join(timeout=2.0)
            worker.stop()

    app = FastAPI(title="AL-Tool v2", version=__version__, lifespan=lifespan)
    app.state.store = store
    app.state.data = data
    app.state.licensing = LicensingService(store)
    app.state.avisos = AvisosService(store)
    app.state.bases = bases
    app.state.configs = configs
    app.state.keys = keys
    app.state.conciliacoes = conciliacoes
    app.state.atribuicoes = atribuicoes
    app.state.maintenance = maintenance
    app.state.sugestao = sugestao
    app.state.buscas = buscas
    app.state.worker = worker

    @app.exception_handler(duckdb.OutOfMemoryException)
    def sem_memoria(_req: Request, _erro: Exception) -> JSONResponse:
        return JSONResponse(status_code=507, content={"error": SEM_MEMORIA})

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "dataDir": os.environ.get("DATA_DIR", ""),
            "dbPath": os.environ.get("DB_PATH", ""),
            "engine": "duckdb+polars",
            "duckdb": duckdb_version(),
            "version": __version__,
        }

    @app.get("/api/diagnostics/env")
    def diagnostics_env() -> dict:
        keys = [
            "APP_PORT", "DATA_DIR", "DB_PATH", "UPLOAD_DIR",
            "EXPORT_DIR", "INGESTS_DIR", "METADATA_DB_PATH",
        ]
        return {k: os.environ.get(k, "") for k in keys}

    app.include_router(license_router, prefix="/api")
    app.include_router(bases_router, prefix="/api")
    app.include_router(conciliacoes_router, prefix="/api")
    app.include_router(atribuicoes_router, prefix="/api")
    app.include_router(keys_router, prefix="/api")
    app.include_router(keys_pairs_router, prefix="/api")
    app.include_router(maintenance_router, prefix="/api")
    app.include_router(nomes_de_coluna_router, prefix="/api")
    app.include_router(sugestao_de_regra_router, prefix="/api")
    app.include_router(debug_router, prefix="/api")
    for r in ALL_CONFIG_ROUTERS:
        app.include_router(r, prefix="/api")

    _mount_spa(app)  # serve o SPA React (client/dist) — registrado por último (catch-all)
    return app


def _preencher_contagens(store: MetadataStore, data: DuckDBStore, parar: threading.Event) -> None:
    try:
        retroativo.preencher(store, data, parar=parar)
    except Exception as e:  # o app abre e funciona sem as contagens antigas
        logging.getLogger(__name__).warning("Contagens antigas não gravadas (%s)", type(e).__name__)


def _mount_spa(app: FastAPI) -> None:
    """Serve o build do React (client/dist) com fallback SPA — igual à v1 (express.static)."""
    client_dist = os.environ.get("CLIENT_DIST")
    if not client_dist or not Path(client_dist).is_dir():
        return
    root = Path(client_dist).resolve()
    index = str(root / "index.html")
    assets = root / "assets"
    if assets.is_dir():
        # Assets têm hash no nome (imutáveis) → podem ser cacheados agressivamente.
        app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

    # index.html NUNCA pode ser cacheado sem revalidar: ele aponta para o bundle com hash,
    # e um build novo troca o hash. Sem isso, o Chromium/Electron reusa o index.html antigo
    # do cache e continua carregando o JS velho após um `client:build`.
    no_cache = {"Cache-Control": "no-cache, must-revalidate"}

    @app.get("/{full_path:path}")
    def spa(full_path: str):  # type: ignore[no-untyped-def]
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"error": "not found"})
        arquivo = _dentro_de(root, full_path)
        if arquivo and arquivo != root / "index.html":
            return FileResponse(str(arquivo))
        return FileResponse(index, headers=no_cache)


def _dentro_de(pasta: Path, caminho: str) -> Path | None:
    """O arquivo que `caminho` aponta, se está em `pasta`: um absoluto, um `..` ou um link podem sair dela."""
    try:
        arquivo = (pasta / caminho).resolve()
        return arquivo if arquivo.is_relative_to(pasta) and arquivo.is_file() else None
    except (OSError, ValueError, RuntimeError):  # nome que o sistema não aceita, ou link em círculo
        return None


app = create_app()
