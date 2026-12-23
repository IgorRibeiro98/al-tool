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
from ..metadata.store import MetadataStore

# "conciliacao_7_a" e "conciliacao_7_b" são as bases juntas de um job com vários períodos.
_RESULT_PREFIXES = ("conciliacao_", "atribuicao_result_")
# Tabelas de metadados com dados do usuário e suas filas (tudo que a limpeza completa zera).
_DATA_TABLES = (
    "base_columns", "ingest_jobs", "derived_column_jobs", "export_jobs", "jobs_conciliacao",
    "atribuicao_run_keys", "atribuicao_export_jobs", "atribuicao_runs", "bases", "avisos",
)


def _clear_dir(env_key: str) -> int:
    d = os.environ.get(env_key)
    if not d or not Path(d).is_dir():
        return 0
    n = 0
    for f in Path(d).iterdir():
        try:
            if f.is_file():
                f.unlink()
                n += 1
        except OSError:
            pass
    return n


class MaintenanceService:
    def __init__(self, store: MetadataStore, data: DuckDBStore) -> None:
        self._store = store
        self._data = data

    def cleanup_storage(self) -> dict[str, Any]:
        deleted = {
            "deletedUploads": _clear_dir("UPLOAD_DIR"),
            "deletedIngests": _clear_dir("INGESTS_DIR"),
            "deletedExports": _clear_dir("EXPORT_DIR"),
        }
        # Os exportados foram junto: sem isto, a tela ofereceria baixar um arquivo que não existe mais.
        with self._store.tx() as con:
            for table in ("jobs_conciliacao", "atribuicao_runs"):
                con.execute(f"UPDATE {table} SET arquivo_exportado=NULL, export_status=NULL")
        return {**deleted, "message": "storage cleanup finished"}

    def _drop_tables(self, prefixes: tuple[str, ...]) -> list[str]:
        with self._data.use() as con:
            names = [
                r[0] for r in con.execute(
                    "SELECT table_name FROM information_schema.tables"
                ).fetchall()
                if str(r[0]).startswith(prefixes)
            ]
            for t in names:
                con.execute(f'DROP TABLE IF EXISTS "{t}"')
        return names

    def cleanup_results(self, ttl_days: int = 7) -> dict[str, Any]:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=ttl_days)).isoformat()
        dropped = self._drop_tables(_RESULT_PREFIXES)
        deleted_exports = _clear_dir("EXPORT_DIR")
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
            "droppedTables": dropped_tables,
            "droppedResultTables": dropped_results,
            "deletedBases": deleted["bases"],
            "deletedJobs": deleted["jobs_conciliacao"],
            "deletedRuns": deleted["atribuicao_runs"],
            "message": "cleanup finished",
        }
