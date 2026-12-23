"""MaintenanceService — limpeza de storage e tabelas de resultado.

Port do essencial de routes/maintenance.ts: cleanup de uploads/ingests/exports e drop de
tabelas de resultado (conciliacao_result_*/atribuicao_result_*).
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from ..engine.data_store import DuckDBStore
from ..engine.db import transacao
from ..metadata.store import MetadataStore

# "conciliacao_7_a" e "conciliacao_7_b" são as bases juntas de um job com vários períodos.
_RESULT_PREFIXES = ("conciliacao_", "atribuicao_result_")
# Tabelas de metadados com dados do usuário e suas filas (tudo que a limpeza completa zera).
_DATA_TABLES = (
    "base_columns", "ingest_jobs", "derived_column_jobs", "export_jobs", "jobs_conciliacao",
    "atribuicao_run_keys", "atribuicao_export_jobs", "atribuicao_runs", "bases", "avisos",
)


def _clear_dir(env_key: str) -> tuple[int, int]:
    """Apaga os arquivos da pasta. Devolve quantos apagou e quantos não conseguiu apagar."""
    d = os.environ.get(env_key)
    if not d or not Path(d).is_dir():
        return 0, 0
    apagados = falhas = 0
    for f in Path(d).iterdir():
        try:
            if f.is_file():
                f.unlink()
                apagados += 1
        except OSError:  # aberto em outro programa ou sem permissão
            falhas += 1
    return apagados, falhas


class MaintenanceService:
    def __init__(self, store: MetadataStore, data: DuckDBStore) -> None:
        self._store = store
        self._data = data

    def cleanup_storage(self) -> dict[str, Any]:
        uploads, uploads_falhos = _clear_dir("UPLOAD_DIR")
        ingests, ingests_falhos = _clear_dir("INGESTS_DIR")
        exports, exports_falhos = _clear_dir("EXPORT_DIR")
        self._esquecer_exportados()
        return {
            "deletedUploads": uploads,
            "deletedIngests": ingests,
            "deletedExports": exports,
            "failedFiles": uploads_falhos + ingests_falhos + exports_falhos,
            "message": "storage cleanup finished",
        }

    def _esquecer_exportados(self) -> None:
        """Sem isto, a tela ofereceria baixar um arquivo que não existe mais.

        O que continua no disco fica como está, e a exportação na fila ou em andamento segue o seu curso.
        """
        with self._store.tx() as con:
            for table in ("jobs_conciliacao", "atribuicao_runs"):
                gravados = con.execute(
                    f"SELECT id, arquivo_exportado FROM {table} WHERE arquivo_exportado IS NOT NULL"
                ).fetchall()
                con.executemany(
                    f"UPDATE {table} SET arquivo_exportado=NULL, export_status=CASE "
                    "WHEN export_status IN ('READY', 'DONE', 'FAILED') THEN NULL ELSE export_status END "
                    "WHERE id=?",
                    [(r["id"],) for r in gravados if not Path(r["arquivo_exportado"]).exists()],
                )

    def _drop_tables(self, prefixes: tuple[str, ...]) -> list[str]:
        with self._data.use() as con:
            names = [
                r[0] for r in con.execute(
                    "SELECT table_name FROM information_schema.tables"
                ).fetchall()
                if str(r[0]).startswith(prefixes)
            ]
            # Juntas: o resultado não pode sobrar sem as bases unidas que ele consulta.
            with transacao(con):
                for t in names:
                    con.execute(f'DROP TABLE IF EXISTS "{t}"')
        return names

    def cleanup_results(self, ttl_days: int = 7) -> dict[str, Any]:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=ttl_days)).isoformat()
        dropped = self._drop_tables(_RESULT_PREFIXES)
        deleted_exports, _ = _clear_dir("EXPORT_DIR")
        with self._store.tx() as con:
            updated = con.execute(
                "UPDATE jobs_conciliacao SET arquivo_exportado=NULL, export_status=NULL"
            ).rowcount or 0
        return {
            "cutoff": cutoff, "ttlDays": ttl_days, "droppedTables": dropped,
            "deletedExports": deleted_exports, "deletedStray": 0, "updatedJobs": updated,
            "message": "cleanup results finished",
        }

    def cleanup(self) -> dict[str, Any]:
        """Zera os dados do app: arquivos, bases, conciliações e atribuições.

        Preserva configurações, chaves e subtipos, como na v1.
        """
        storage = self.cleanup_storage()
        dropped_results = self._drop_tables(_RESULT_PREFIXES)
        dropped_tables = self._drop_tables(("base_",))
        with self._store.tx() as con:
            deleted = {
                table: con.execute(f"DELETE FROM {table}").rowcount for table in _DATA_TABLES
            }
        return {
            "deletedUploads": storage["deletedUploads"],
            "deletedIngests": storage["deletedIngests"],
            "deletedExports": storage["deletedExports"],
            "failedFiles": storage["failedFiles"],
            "droppedTables": dropped_tables,
            "droppedResultTables": dropped_results,
            "deletedBases": deleted["bases"],
            "deletedJobs": deleted["jobs_conciliacao"],
            "deletedRuns": deleted["atribuicao_runs"],
            "message": "cleanup finished",
        }
