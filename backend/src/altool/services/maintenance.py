"""MaintenanceService — limpeza de storage e tabelas de resultado.

Port do essencial de routes/maintenance.ts: cleanup de uploads/ingests/exports e drop de
tabelas de resultado (conciliacao_result_*/atribuicao_result_*).
"""

from __future__ import annotations

import logging
import os
import re
import stat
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


_log = logging.getLogger(__name__)


def _nao_apagou(caminho: Path, erro: OSError) -> None:
    _log.warning("Não foi possível apagar %s: %s", caminho, erro)


def _atalho(p: Path) -> bool:
    """Link simbólico ou junção do Windows: apaga-se o atalho, nunca o que está do outro lado."""
    return p.is_symlink() or getattr(p.lstat(), "st_reparse_tag", 0) == getattr(
        stat, "IO_REPARSE_TAG_MOUNT_POINT", -1)


def apagar_pasta(pasta: Path) -> tuple[int, int]:
    """Apaga a pasta inteira de uma conciliação. Devolve quantos arquivos apagou e quantos não."""
    apagados = falhas = 0
    try:
        if _atalho(pasta):
            pasta.unlink(missing_ok=True)
            return 1, 0
        for f in list(pasta.iterdir()):
            if f.is_dir() and not _atalho(f):
                a, n = apagar_pasta(f)
                apagados, falhas = apagados + a, falhas + n
                continue
            try:
                f.unlink(missing_ok=True)
                apagados += 1
            except OSError as e:
                _nao_apagou(f, e)
                falhas += 1
    except (FileNotFoundError, NotADirectoryError):  # não há pasta
        return apagados, falhas
    except OSError as e:
        _nao_apagou(pasta, e)
        return apagados, falhas + 1
    _remover_se_vazia(pasta)
    return apagados, falhas


def apagar_exportado(store: MetadataStore, arquivo: Path, pasta: Path) -> int:
    """Apaga um arquivo que ninguém usa mais: chame depois de tirar o caminho de quem o usava.
    Devolve 1 se não conseguiu.

    Só dentro de `pasta`, a das exportações, e nunca o que alguma conciliação ou atribuição usa.
    """
    try:
        if not arquivo.resolve().is_relative_to(pasta.resolve()) or not os.path.isfile(arquivo):
            return 0
        em_uso = store.query_all(
            "SELECT arquivo_exportado a FROM jobs_conciliacao WHERE arquivo_exportado IS NOT NULL "
            "UNION ALL SELECT arquivo_exportado FROM atribuicao_runs "
            "WHERE arquivo_exportado IS NOT NULL")
        if not any(_mesmo_arquivo(arquivo, r["a"]) for r in em_uso):
            arquivo.unlink(missing_ok=True)
        return 0
    except OSError as e:  # aberto em outro programa, sem permissão ou fora de alcance
        _nao_apagou(arquivo, e)
        return 1


def _mesmo_arquivo(a: Path, b: str | Path) -> bool:
    """Pelo sistema de arquivos: no Windows, maiúsculas e minúsculas dão no mesmo arquivo."""
    try:
        return os.path.samefile(a, b)
    except OSError:  # o outro não existe
        return False


def _remover_se_vazia(pasta: Path) -> None:
    try:
        pasta.rmdir()
    except OSError:  # sobrou um arquivo, já contado, ou a pasta está aberta
        pass


def _continua_no_disco(caminho: str) -> bool:
    """Só quem diz que sumiu é o sistema; não conseguir olhar não é sumir.

    `Path.exists` não serve: sem permissão, levanta no Python 3.12 e responde False no 3.14.
    """
    try:
        os.stat(caminho)
    except (FileNotFoundError, NotADirectoryError):
        return False
    except OSError:
        return True
    return True


def _clear_exports() -> tuple[int, int]:
    """Como `_clear_dir`, mais as pastas das conciliações (`EXPORT_DIR/{id}`), e só elas."""
    apagados, falhas = _clear_dir("EXPORT_DIR")
    d = os.environ.get("EXPORT_DIR")
    if not d or not Path(d).is_dir():
        return apagados, falhas
    for pasta in Path(d).iterdir():
        try:
            if re.fullmatch(r"[0-9]+", pasta.name) and pasta.is_dir() and not _atalho(pasta):
                a, n = _clear_dir_em(pasta)
                apagados, falhas = apagados + a, falhas + n
                _remover_se_vazia(pasta)
        except FileNotFoundError:  # excluída junto com a conciliação
            pass
        except OSError as e:
            _nao_apagou(pasta, e)
            falhas += 1
    return apagados, falhas


def _clear_dir(env_key: str) -> tuple[int, int]:
    """Apaga os arquivos da pasta. Devolve quantos apagou e quantos não conseguiu apagar."""
    d = os.environ.get(env_key)
    if not d or not Path(d).is_dir():
        return 0, 0
    return _clear_dir_em(Path(d))


def _clear_dir_em(pasta: Path) -> tuple[int, int]:
    """Só os arquivos diretamente na pasta; subpastas ficam."""
    apagados = falhas = 0
    for f in pasta.iterdir():
        try:
            if f.is_file():
                f.unlink(missing_ok=True)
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
        exports, exports_falhos = _clear_exports()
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
                    [(r["id"],) for r in gravados if not _continua_no_disco(r["arquivo_exportado"])],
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
        deleted_exports, _ = _clear_exports()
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
        with self._data.use():  # uma leitura no intervalo deixaria no disco a tabela de uma base apagada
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
