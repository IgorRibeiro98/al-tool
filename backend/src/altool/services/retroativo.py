"""Completa as contagens do que foi feito antes de elas serem gravadas.

Roda em segundo plano ao abrir o app, ao lado do trabalho do usuário, do mais novo ao mais antigo,
como as listas mostram: só grava onde a coluna continua vazia e a tabela ainda é a que foi contada.
O que não der para contar fica vazio e é tentado de novo na próxima abertura.
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
from typing import Any, Callable

from ..engine.data_store import DuckDBStore
from ..metadata.store import MetadataStore
from . import notas

_log = logging.getLogger(__name__)


def preencher(
    store: MetadataStore, data: DuckDBStore, *, parar: threading.Event | None = None
) -> int:
    """Devolve quantas bases, conciliações e atribuições preencheu. `parar`: o app está fechando."""
    filas: tuple[tuple[str, str, Callable[..., int]], ...] = (
        ("Base",
         "SELECT id, tabela_sqlite FROM bases WHERE linhas IS NULL AND tabela_sqlite <> '' "
         "ORDER BY id DESC",
         _base),
        ("Conciliação",
         "SELECT id, result_table_name FROM jobs_conciliacao "
         "WHERE status = 'DONE' AND resumo IS NULL ORDER BY id DESC",
         _conciliacao),
        ("Atribuição",
         "SELECT id, result_table_name, base_destino_id, linhas, created_at FROM atribuicao_runs "
         "WHERE status = 'DONE' AND (linhas IS NULL OR total_destino IS NULL) ORDER BY id DESC",
         _atribuicao),
    )
    feitos = 0
    for nome, sql, um in filas:
        for item in store.query_all(sql):
            if parar is not None and parar.is_set():
                return feitos
            try:
                feitos += um(store, data, item)
            except Exception as e:  # só o tipo: a mensagem pode trazer dado do cliente
                _log.warning("%s %s: contagem não gravada (%s)", nome, item["id"],
                             type(e).__name__)
    return feitos


def _base(store: MetadataStore, data: DuckDBStore, base: sqlite3.Row) -> int:
    tabela = base["tabela_sqlite"]
    with data.ler() as con:
        linhas = _linhas(con, tabela)
    if linhas is None:
        return 0
    return _gravar(store, "UPDATE bases SET linhas=? WHERE id=? AND linhas IS NULL "
                          "AND tabela_sqlite=?", (linhas, base["id"], tabela))


def _conciliacao(store: MetadataStore, data: DuckDBStore, job: sqlite3.Row) -> int:
    tabela = job["result_table_name"] or f"conciliacao_result_{job['id']}"
    with data.ler() as con:
        resumo = notas.contar(con, tabela) if _existe(con, tabela) else _sem_resultado()
    return _gravar(
        store, "UPDATE jobs_conciliacao SET resumo=? WHERE id=? AND resumo IS NULL "
               "AND result_table_name IS ?",
        (json.dumps(resumo, ensure_ascii=False), job["id"], job["result_table_name"]))


def _atribuicao(store: MetadataStore, data: DuckDBStore, run: sqlite3.Row) -> int:
    tabela = run["result_table_name"] or f"atribuicao_result_{run['id']}"
    # O aviso guarda quantas linhas ficaram sem par na época; a base pode ter sido relida depois.
    sem_par = store.query_one(
        "SELECT quantidade FROM avisos WHERE escopo='atribuicao' AND escopo_id=? "
        "AND codigo='SEM_CORRESPONDENCIA'", (run["id"],))
    base = store.query_one(
        "SELECT tabela_sqlite FROM bases WHERE id=?", (run["base_destino_id"],))
    destino = None
    if not sem_par and base is not None and not _relida(store, run):
        destino = base["tabela_sqlite"]
    with data.ler() as con:
        linhas = run["linhas"] if run["linhas"] is not None else _linhas(con, tabela)
        atual = _linhas(con, destino) if destino else None
    if linhas is None:
        return 0
    total = linhas + sem_par["quantidade"] if sem_par else atual
    if total is not None and total < linhas:  # a base de hoje já não é a daquela vez
        total = destino = None
    # Só preenche o que está vazio, e só conta como feito se há algo novo para gravar.
    return _gravar(
        store, "UPDATE atribuicao_runs SET linhas=COALESCE(linhas, ?), "
               "total_destino=COALESCE(total_destino, ?) WHERE id=? "
               "AND (linhas IS NULL OR (total_destino IS NULL AND ? IS NOT NULL)) "
               "AND result_table_name IS ? AND (? IS NULL OR EXISTS "
               "(SELECT 1 FROM bases WHERE id=? AND tabela_sqlite=?))",
        (linhas, total, run["id"], total, run["result_table_name"], destino,
         run["base_destino_id"], destino))


def _relida(store: MetadataStore, run: sqlite3.Row) -> bool:
    """Se a base de destino foi lida de novo depois da atribuição: as linhas podem ser outras.

    Uma leitura em andamento ou que falhou também conta: a tabela pode já ter sido trocada.
    """
    return store.query_one(
        "SELECT 1 FROM ingest_jobs WHERE base_id=? AND status <> 'PENDING' AND updated_at > ?",
        (run["base_destino_id"], run["created_at"])) is not None


def _gravar(store: MetadataStore, sql: str, params: tuple[object, ...]) -> int:
    with store.tx() as con:
        return con.execute(sql, params).rowcount


def _existe(con: Any, tabela: str) -> bool:
    return con.execute(
        "SELECT 1 FROM information_schema.tables WHERE table_name = ?", (tabela,)
    ).fetchone() is not None


def _linhas(con: Any, tabela: str) -> int | None:
    if not _existe(con, tabela):
        return None
    return int(con.execute(f'SELECT count(*) FROM "{tabela}"').fetchone()[0])


def _sem_resultado() -> dict[str, Any]:
    """O resumo de uma rodada cujo resultado já não existe: zerado, para não tentar de novo."""
    return {"situacao": dict.fromkeys(notas.SITUACOES, 0), "grupo": {"a": {}, "b": {}},
            "grupos": [], "linhas": {"a": 0, "b": 0}}
