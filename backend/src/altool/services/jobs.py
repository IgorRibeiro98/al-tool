"""Modelo de job genérico (SQLite) + worker multi-fila.

Cada tipo de job é uma tabela com colunas `id, status, erro, updated_at` (PENDING→RUNNING→
DONE/FAILED). O claim é serializado pelo lock do MetadataStore (sidecar local single-user).

`process_pending_once(store, table, process)` roda UM job de forma síncrona (testes
determinísticos); `JobWorker` drena várias filas em background. O `process` recebe a linha
do job e faz o trabalho, levantando exceção em erro.
"""

from __future__ import annotations

import sqlite3
import threading
from typing import Any, Callable, Sequence

import duckdb

from ..metadata.store import MetadataStore

JobProcessor = Callable[[sqlite3.Row], None]
EM_ANDAMENTO = ("PENDING", "RUNNING")


SEM_MEMORIA = (
    "Faltou memória ou espaço em disco para esta operação. Feche outros programas, libere espaço no "
    "disco e tente de novo. Se continuar, divida o arquivo em partes menores, por exemplo por mês.")


def _faltou_memoria(erro: Exception) -> bool:
    """O DuckDB usa o disco quando a memória acaba; com o disco cheio, a falha é de gravação."""
    return isinstance(erro, duckdb.OutOfMemoryException) or (
        isinstance(erro, duckdb.IOException) and "could not write" in str(erro).lower())


# --------------------------------------------------------------- fila genérica

def get_job(store: MetadataStore, table: str, job_id: int) -> sqlite3.Row | None:
    return store.query_one(f"SELECT * FROM {table} WHERE id = ?", (job_id,))


def latest_job(
    store: MetadataStore, table: str, where_col: str, where_val: object
) -> sqlite3.Row | None:
    return store.query_one(
        f"SELECT * FROM {table} WHERE {where_col} = ? ORDER BY id DESC LIMIT 1", (where_val,)
    )


def _claim_next(store: MetadataStore, table: str) -> sqlite3.Row | None:
    with store.tx() as con:
        row = con.execute(
            f"SELECT * FROM {table} WHERE status = 'PENDING' ORDER BY id LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        con.execute(
            f"UPDATE {table} SET status='RUNNING', updated_at=datetime('now') WHERE id=?",
            (row["id"],),
        )
        return row


def mark(store: MetadataStore, table: str, job_id: int, status: str, erro: str | None = None) -> None:
    with store.tx() as con:
        con.execute(
            f"UPDATE {table} SET status=?, erro=?, updated_at=datetime('now') WHERE id=?",
            (status, erro, job_id),
        )


def process_pending_once(store: MetadataStore, table: str, process: JobProcessor) -> bool:
    """Processa UM job pendente de `table`. Retorna True se processou algo."""
    job = _claim_next(store, table)
    if job is None:
        return False
    try:
        process(job)
        mark(store, table, int(job["id"]), "DONE")
    except Exception as e:
        mark(store, table, int(job["id"]), "FAILED",
             SEM_MEMORIA if _faltou_memoria(e) else str(e) or "erro")
    return True


INTERROMPIDO = "Interrompido: o aplicativo foi fechado durante a execução. Rode novamente."
_FILAS = ("ingest_jobs", "jobs_conciliacao", "export_jobs", "atribuicao_runs",
          "atribuicao_export_jobs", "derived_column_jobs")


def recuperar_interrompidos(store: MetadataStore) -> int:
    """Ao abrir o app, nada pode estar em execução: o que ficou RUNNING foi interrompido."""
    n = 0
    with store.tx() as con:
        for fila in _FILAS:
            n += con.execute(
                f"UPDATE {fila} SET status='FAILED', erro=?, updated_at=datetime('now') "
                "WHERE status='RUNNING'", (INTERROMPIDO,)).rowcount
        for dono in ("jobs_conciliacao", "atribuicao_runs"):
            con.execute(
                f"UPDATE {dono} SET export_status='FAILED', export_progress=NULL "
                "WHERE export_status NOT IN ('PENDING', 'READY', 'DONE', 'FAILED')")
        # Fechado com o XLSX já fora da fila, à espera da trava: a atribuição ainda o dava como pedido.
        con.execute(
            "UPDATE atribuicao_runs SET export_status='FAILED', export_progress=NULL "
            "WHERE export_status='PENDING' AND NOT EXISTS (SELECT 1 FROM atribuicao_export_jobs "
            "WHERE atribuicao_run_id=atribuicao_runs.id AND status='PENDING')")
        # Ele pode ter sido fechado depois de mudar a tabela de uma base e antes de anotar a versão.
        con.execute("UPDATE bases SET versao = versao + 1")
        _anotar_leituras_de_outra_versao(con)
    return n


def _anotar_leituras_de_outra_versao(con: sqlite3.Connection) -> None:
    """Quem volta para a versão anterior e lê uma base troca a tabela sem mudar `leituras` nem `linhas`.

    Só a tabela não basta: ela também troca por uma cópia, com os mesmos dados. `linhas` fica vazia
    até ser contada (`retroativo`).
    """
    con.execute(
        "UPDATE bases SET leituras = leituras + 1, linhas = NULL WHERE tabela_sqlite <> tabela_vista "
        "AND EXISTS (SELECT 1 FROM ingest_jobs WHERE base_id = bases.id AND status <> 'PENDING' "
        "AND id > COALESCE(leitura_vista, 0))")
    con.execute(
        "UPDATE bases SET tabela_vista = tabela_sqlite, leitura_vista = (SELECT max(id) FROM "
        "ingest_jobs WHERE base_id = bases.id AND status <> 'PENDING')")


# --------------------------------------------------------------- ingest (wrappers)

def enqueue_ingest(
    store: MetadataStore, base_id: int, *, automatica: bool = False, reler: bool = False
) -> dict[str, Any] | None:
    """Pede a leitura da base e devolve a que está valendo. None se a base não existe.

    Quem decide é o banco, numa transação só: cada janela aberta pede pelo que viu na tela, que pode ser
    antigo. Já na fila ou em andamento, vale a que existe. Ler de novo descarta as colunas criadas na base:
    a que já tem dados só é lida com `reler`, que é a pessoa confirmando. A `automatica` nunca relê, nem
    insiste na que falhou.
    """
    with store.tx() as con:
        base = con.execute("SELECT tabela_sqlite FROM bases WHERE id=?", (base_id,)).fetchone()
        if base is None:
            return None
        job = con.execute(
            "SELECT id, status FROM ingest_jobs WHERE base_id=? ORDER BY id DESC LIMIT 1", (base_id,)
        ).fetchone()
        status = job["status"] if job else None
        em_curso = status in EM_ANDAMENTO
        tem_dados = bool(base["tabela_sqlite"])
        if em_curso or (tem_dados and (automatica or not reler)) or (automatica and status == "FAILED"):
            return {"jobId": int(job["id"]) if job else None, "status": status}
        cur = con.execute(
            "INSERT INTO ingest_jobs (base_id, status) VALUES (?, 'PENDING')", (base_id,)
        )
        return {"jobId": int(cur.lastrowid or 0), "status": "PENDING"}


def sendo_lida(store: MetadataStore, base_id: object) -> bool:
    """Se há uma leitura da base na fila ou em andamento."""
    return store.query_one(
        "SELECT 1 FROM ingest_jobs WHERE base_id=? AND status IN (?, ?)",
        (base_id, *EM_ANDAMENTO)) is not None


def get_ingest_job(store: MetadataStore, job_id: int) -> sqlite3.Row | None:
    return get_job(store, "ingest_jobs", job_id)


# --------------------------------------------------------------- worker

class JobWorker:
    """Thread que drena uma ou mais filas em background."""

    def __init__(
        self,
        store: MetadataStore,
        handlers: Sequence[tuple[str, JobProcessor]],
        *,
        poll_interval: float = 0.5,
    ) -> None:
        self._store = store
        self._handlers = list(handlers)
        self._poll = poll_interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="job-worker", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.is_set():
            did = False
            for table, process in self._handlers:
                try:
                    did = process_pending_once(self._store, table, process) or did
                except Exception:
                    pass
            if not did:
                self._stop.wait(self._poll)

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=2.0)
