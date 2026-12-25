"""Metadata store — SQLite (stdlib) para metadados/filas/configs.

Arquitetura híbrida (§2.1 do plano): SQLite transacional para metadados; DuckDB para
os dados pesados. Aqui vive o schema OLTP (license, bases, jobs, configs…) que espelha
as migrações da v1. Bootstrap idempotente via DDL `CREATE TABLE IF NOT EXISTS`.

Conexão única persistente (check_same_thread=False + lock): adequado a um sidecar local
single-user, evita overhead por-request e funciona com `:memory:` compartilhado nos testes.
"""

from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

# DDL das tabelas de metadados. Espelha as migrações da v1 (adicionar conforme as fatias).
_SCHEMA: tuple[str, ...] = (
    # Licença (apps/api/migrations/..._create_license_table.js)
    """
    CREATE TABLE IF NOT EXISTS license (
        id INTEGER PRIMARY KEY,
        license_key TEXT,
        activation_token TEXT,
        machine_fingerprint TEXT,
        status TEXT,
        expires_at TEXT,
        last_success_online_validation_at TEXT,
        next_online_validation_at TEXT,
        last_error TEXT
    )
    """,
    # Bases (campo tabela_sqlite mantido pelo contrato; guarda o nome da tabela DuckDB).
    """
    CREATE TABLE IF NOT EXISTS bases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tipo TEXT NOT NULL,
        nome TEXT,
        periodo TEXT,
        arquivo_caminho TEXT,
        tabela_sqlite TEXT,
        arquivo_arrow_path TEXT,
        header_linha_inicial INTEGER DEFAULT 1,
        header_coluna_inicial INTEGER DEFAULT 1,
        subtype TEXT,
        reference_base_id INTEGER,
        conversion_status TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS base_columns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_id INTEGER NOT NULL,
        col_index INTEGER NOT NULL,
        excel_name TEXT,
        sqlite_name TEXT,
        is_monetary INTEGER DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ingest_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        erro TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS base_subtypes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS derived_column_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_id INTEGER NOT NULL,
        source_column TEXT,
        target_column TEXT,
        operation TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        total_rows INTEGER,
        processed_rows INTEGER DEFAULT 0,
        progress REAL DEFAULT 0,
        erro TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    # Config de conciliação (chaves denormalizadas como JSON, igual à v1).
    """
    CREATE TABLE IF NOT EXISTS configs_conciliacao (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT,
        base_contabil_id INTEGER,
        base_fiscal_id INTEGER,
        chaves_contabil TEXT,
        chaves_fiscal TEXT,
        coluna_conciliacao_contabil TEXT,
        coluna_conciliacao_fiscal TEXT,
        inverter_sinal_fiscal INTEGER DEFAULT 0,
        limite_diferenca_imaterial REAL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS configs_estorno (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_id INTEGER,
        nome TEXT,
        coluna_a TEXT,
        coluna_b TEXT,
        coluna_soma TEXT,
        limite_zero REAL DEFAULT 0,
        ativa INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS configs_cancelamento (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_id INTEGER,
        nome TEXT,
        coluna_indicador TEXT,
        valor_cancelado TEXT,
        valor_nao_cancelado TEXT,
        ativa INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS configs_mapeamento_bases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT,
        base_contabil_id INTEGER,
        base_fiscal_id INTEGER,
        mapeamentos TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    # Chaves de uma config de conciliação (para a response expandida do contrato).
    """
    CREATE TABLE IF NOT EXISTS configs_conciliacao_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        config_conciliacao_id INTEGER NOT NULL,
        key_identifier TEXT,
        keys_pair_id INTEGER,
        contabil_key_id INTEGER,
        fiscal_key_id INTEGER,
        ordem INTEGER DEFAULT 0
    )
    """,
    # Job/queue de conciliação (a própria linha é o item da fila via `status`).
    """
    CREATE TABLE IF NOT EXISTS jobs_conciliacao (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        erro TEXT,
        config_conciliacao_id INTEGER,
        config_estorno_id INTEGER,
        config_cancelamento_id INTEGER,
        config_mapeamento_id INTEGER,
        base_contabil_id_override INTEGER,
        base_fiscal_id_override INTEGER,
        arquivo_exportado TEXT,
        export_progress REAL,
        export_status TEXT,
        pipeline_stage TEXT,
        pipeline_progress REAL,
        result_table_name TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    # Fila de export (reusa o JobWorker; atualiza export_status em jobs_conciliacao).
    """
    CREATE TABLE IF NOT EXISTS export_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conciliacao_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        erro TEXT,
        sheets TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    # Keys (definições) e KeysPairs — colunas por base_tipo/subtipo.
    """
    CREATE TABLE IF NOT EXISTS keys_definitions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT,
        descricao TEXT,
        base_tipo TEXT,
        base_subtipo TEXT,
        columns TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS keys_pairs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT,
        descricao TEXT,
        contabil_key_id INTEGER,
        fiscal_key_id INTEGER,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    # Runs de atribuição (a linha é a fila via `status`; CREATED → PENDING no /start).
    """
    CREATE TABLE IF NOT EXISTS atribuicao_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT,
        base_origem_id INTEGER,
        base_destino_id INTEGER,
        mode_write TEXT,
        selected_columns_json TEXT,
        update_original_base INTEGER DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'CREATED',
        erro TEXT,
        pipeline_stage TEXT,
        pipeline_progress REAL,
        result_table_name TEXT,
        export_status TEXT,
        export_progress REAL,
        arquivo_exportado TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS atribuicao_run_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        atribuicao_run_id INTEGER NOT NULL,
        keys_pair_id INTEGER NOT NULL,
        key_identifier TEXT,
        ordem INTEGER DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS atribuicao_export_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        atribuicao_run_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        erro TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
    )
    """,
    # Avisos de qualidade: tudo que o app descartou, zerou ou não entendeu.
    """
    CREATE TABLE IF NOT EXISTS avisos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        escopo TEXT NOT NULL,
        escopo_id INTEGER NOT NULL,
        codigo TEXT NOT NULL,
        severidade TEXT NOT NULL,
        mensagem TEXT NOT NULL,
        quantidade INTEGER NOT NULL DEFAULT 0,
        exemplos TEXT,
        created_at TEXT DEFAULT (datetime('now'))
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_avisos_escopo ON avisos (escopo, escopo_id)",
    # Outros nomes das colunas (`services.nomes_de_coluna`): o layout é a lista de títulos da
    # planilha, e `dono` é a chave ou a regra que guarda a coluna.
    """
    CREATE TABLE IF NOT EXISTS layouts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lado TEXT NOT NULL,        -- 'a' ou 'b'
        titulos TEXT NOT NULL,     -- JSON, na ordem da planilha, sem as colunas do app
        UNIQUE (lado, titulos)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS nomes_de_coluna (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dono TEXT NOT NULL,        -- 'chave', 'conciliacao', 'estorno' ou 'cancelamento'
        dono_id INTEGER NOT NULL,
        lado TEXT NOT NULL,
        coluna TEXT NOT NULL,      -- o nome interno que está na regra; de derivada, o da origem
        layout_id INTEGER NOT NULL,
        titulo TEXT NOT NULL,      -- o título na planilha; vazio se ela não tem
        posicao INTEGER NOT NULL,  -- o lugar dela em `layouts.titulos`, a partir de zero
        nome TEXT NOT NULL,        -- o nome interno na base confirmada, só para ler
        dinheiro INTEGER NOT NULL DEFAULT 0,
        visto_em TEXT,             -- para ler: "Livro de Entradas, 02/2030"
        created_at TEXT DEFAULT (datetime('now')),
        UNIQUE (dono, dono_id, lado, coluna, layout_id)
    )
    """,
)


# Migrações aditivas idempotentes (ALTER) para DBs já criados — CREATE IF NOT EXISTS não
# altera tabela existente. Cada uma roda em try/except (ignora "duplicate column").
_MIGRATIONS: tuple[str, ...] = (
    "ALTER TABLE export_jobs ADD COLUMN sheets TEXT",
    "ALTER TABLE jobs_conciliacao ADD COLUMN fotografia TEXT",
    "ALTER TABLE bases ADD COLUMN coluna_valor TEXT",
    "ALTER TABLE base_columns ADD COLUMN derivada TEXT",  # "ABS"/"INVERTER" criadas pelo app
    # Listas JSON: etapas a rodar, e as bases de cada lado quando há mais de uma.
    "ALTER TABLE jobs_conciliacao ADD COLUMN etapas TEXT",
    "ALTER TABLE jobs_conciliacao ADD COLUMN bases_a TEXT",
    "ALTER TABLE jobs_conciliacao ADD COLUMN bases_b TEXT",
    # Contagens gravadas ao terminar o trabalho: as listas não consultam o DuckDB.
    "ALTER TABLE jobs_conciliacao ADD COLUMN resumo TEXT",  # JSON de `notas.contar`
    "ALTER TABLE bases ADD COLUMN linhas INTEGER",
    "ALTER TABLE atribuicao_runs ADD COLUMN linhas INTEGER",  # linhas do destino com par
    "ALTER TABLE atribuicao_runs ADD COLUMN total_destino INTEGER",
    "ALTER TABLE bases ADD COLUMN versao INTEGER NOT NULL DEFAULT 1",  # ver `versoes.mudou`
    "ALTER TABLE derived_column_jobs ADD COLUMN ja_existia INTEGER",  # a cópia já estava na base
    "ALTER TABLE atribuicao_runs ADD COLUMN fotografia TEXT",  # ver `foto_da_atribuicao`
    # Quantas vezes o arquivo da base foi lido, desde que se conta.
    "ALTER TABLE bases ADD COLUMN leituras INTEGER NOT NULL DEFAULT 0",
    # Até onde esta versão acompanhou a base: a tabela dela e a última leitura (`ingest_jobs.id`). Ver
    # `jobs._anotar_leituras_de_outra_versao`.
    "ALTER TABLE bases ADD COLUMN tabela_vista TEXT",
    "ALTER TABLE bases ADD COLUMN leitura_vista INTEGER",
    # JSON {contabil, fiscal}: as colunas da chave que a tela mostrou. Nulo: valem as de hoje.
    "ALTER TABLE atribuicao_run_keys ADD COLUMN colunas TEXT",
    # Dado por quem pede: repetir o pedido não cria outra.
    "ALTER TABLE atribuicao_runs ADD COLUMN identificador TEXT",
    # A planilha não a tem: é uma derivada, a de um botão da tela ou a que uma cópia trouxe.
    "ALTER TABLE base_columns ADD COLUMN do_app INTEGER NOT NULL DEFAULT 0",
    # As que a versão anterior criou, a cada abertura: dá para voltar a ela. Só as que é certo. As da
    # planilha são gravadas em sequência, numa transação só; a que foge da sequência entrou depois.
    # O nome não prova: a planilha exportada pelo app, importada, tem uma coluna "abs_valor".
    """
    UPDATE base_columns SET do_app = 1 WHERE id IN (
        SELECT c.id FROM base_columns c
        JOIN base_columns primeira ON primeira.base_id = c.base_id AND primeira.col_index = 0
        WHERE c.do_app = 0 AND c.id - c.col_index <> primeira.id)
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_atribuicao_identificador "
    "ON atribuicao_runs (identificador)",
    "ALTER TABLE jobs_conciliacao ADD COLUMN identificador TEXT",  # como o de atribuicao_runs
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_conciliacao_identificador "
    "ON jobs_conciliacao (identificador)",
)


class MetadataStore:
    """Acesso ao SQLite de metadados. Uma conexão persistente por instância."""

    def __init__(self, db_path: str | os.PathLike[str]) -> None:
        self._path = str(db_path)
        self._lock = threading.RLock()
        self._nivel = 0  # transações abertas uma dentro da outra, na thread que tem a trava
        self._con = sqlite3.connect(self._path, timeout=60.0, check_same_thread=False)
        self._con.row_factory = sqlite3.Row

    @property
    def path(self) -> str:
        return self._path

    def bootstrap(self) -> None:
        """Cria as tabelas (idempotente) e aplica PRAGMAs."""
        with self._lock:
            if self._path != ":memory:":
                self._con.execute("PRAGMA journal_mode=WAL")
            self._con.execute("PRAGMA busy_timeout=60000")
            self._con.execute("PRAGMA foreign_keys=ON")
            for ddl in _SCHEMA:
                self._con.execute(ddl)
            for alter in _MIGRATIONS:
                try:
                    self._con.execute(alter)
                except sqlite3.OperationalError:
                    pass  # coluna já existe (DB atual) — migração idempotente
            self._con.commit()

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        """Transação serializada: commit no fim, rollback em erro.

        Ninguém grava enquanto ela está aberta: as consultas feitas dentro veem uma versão só. Uma
        dentro de outra faz parte da de fora, que é quem grava ou desfaz.
        """
        with self._lock:
            self._nivel += 1
            try:
                yield self._con
                if self._nivel == 1:
                    self._con.commit()
            except Exception:
                if self._nivel == 1:
                    self._con.rollback()
                raise
            finally:
                self._nivel -= 1

    def query_one(self, sql: str, params: tuple[object, ...] = ()) -> sqlite3.Row | None:
        with self._lock:
            return self._con.execute(sql, params).fetchone()

    def query_all(self, sql: str, params: tuple[object, ...] = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._con.execute(sql, params).fetchall()

    def close(self) -> None:
        with self._lock:
            self._con.close()


def default_store() -> MetadataStore:
    """Store a partir do ambiente (METADATA_DB_PATH ou DATA_DIR/altool.sqlite); memória em teste."""
    db_path = os.environ.get("METADATA_DB_PATH")
    if not db_path:
        data_dir = os.environ.get("DATA_DIR")
        db_path = str(Path(data_dir) / "altool.sqlite") if data_dir else ":memory:"
    return MetadataStore(db_path)
