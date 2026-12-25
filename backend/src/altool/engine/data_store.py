"""DuckDB data store — conexão persistente para os dados pesados (tabelas base_{id}, resultados).

A metade OLAP do storage híbrido. Conexão única + lock (DuckDB é single-writer; um sidecar
local serializa o acesso). Engine functions recebem `con` via `use()`. Telas que só leem usam
`ler()`, que não espera a trava: uma rodada ou exportação pode segurá-la por minutos.
"""

from __future__ import annotations

import os
import threading
from contextlib import contextmanager
from typing import Iterator

import duckdb

from .db import configurar_sessao, connect


class DuckDBStore:
    def __init__(self, db_path: str | None = None) -> None:
        self._con = connect(db_path)
        self._lock = threading.RLock()

    @contextmanager
    def use(self) -> Iterator[duckdb.DuckDBPyConnection]:
        """Acesso exclusivo serializado à conexão DuckDB."""
        with self._lock:
            yield self._con

    @contextmanager
    def ler(self) -> Iterator[duckdb.DuckDBPyConnection]:
        """Cursor novo, fora da trava, fechado ao sair. Só para leitura.

        Vê apenas o que já foi gravado, numa foto só do banco, tirada na primeira consulta:
        o que for excluído depois continua visível até sair.
        """
        con = self._con.cursor()
        try:
            configurar_sessao(con)
            con.execute("BEGIN TRANSACTION READ ONLY")
            yield con
        finally:
            con.close()

    def close(self) -> None:
        with self._lock:
            self._con.close()


def default_data_store() -> DuckDBStore:
    """Store a partir do ambiente (DB_PATH); em memória se não definido (testes)."""
    return DuckDBStore(os.environ.get("DB_PATH") or None)
