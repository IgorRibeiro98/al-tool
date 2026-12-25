"""BasesService — CRUD de bases + ingestão assíncrona (processador de job).

Espelha routes/bases.ts no essencial: list paginada enriquecida com estado de ingest,
get com rowCount, columns, preview, ingest (enfileira job), delete. `process_ingest` é o
processador chamado pelo JobWorker: ingere o arquivo no DuckDB (base_{id}) e popula base_columns.
"""

from __future__ import annotations

import logging
import math
import os
import sqlite3
from collections import defaultdict
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from math import ceil
from pathlib import Path
from typing import Any, Callable

import duckdb

from ..engine.data_store import DuckDBStore
from ..domain.avisos import ALERTA, INFO, Aviso, numero
from ..domain.nomes_de_coluna import dobrar, parecidos
from ..domain.periodo import normalizar_periodo, sem_o_periodo
from ..domain.valores import ler_valor
from ..engine.ingest import IngestSpec, ResultadoIngestao, ingest
from ..engine.sql_valores import usa_ponto_milhar
from ..metadata.store import MetadataStore
from . import colunas_valor, titulos, versoes
from .avisos import AvisosService
from .jobs import EM_ANDAMENTO, enqueue_ingest
from .nomes_de_coluna import da_planilha

_log = logging.getLogger(__name__)
_DERIVED_SYNC_MAX = 10_000  # acima disso, derivação vira job assíncrono (igual à v1)
_DERIVED_OPS = ("ABS", "INVERTER")


# Cada subtipo com quantas bases e chaves têm o nome dele, como está gravado.
_SUBTIPOS = """
    SELECT s.*, (SELECT count(*) FROM bases b WHERE b.subtype = s.name) AS bases,
           (SELECT count(*) FROM keys_definitions k WHERE k.base_subtipo = s.name) AS chaves
      FROM base_subtypes s"""


class NomeRepetido(Exception):
    """Já existe um com esse nome. A mensagem diz qual."""


def upload_dir() -> Path:
    """Pasta onde o app guarda as planilhas enviadas."""
    return Path(os.environ.get("UPLOAD_DIR") or (Path(os.environ.get("DATA_DIR", ".")) / "uploads"))


def _delete_upload(path: str | None) -> None:
    """Apaga a planilha enviada. Nunca toca em arquivo fora da pasta de uploads."""
    if not path:
        return
    f = Path(path).resolve()
    if f.is_relative_to(upload_dir().resolve()):
        try:
            f.unlink(missing_ok=True)
        except OSError:
            pass  # arquivo em uso (Windows): a base sai mesmo assim, como na v1


def _nome_do_subtipo(tx: sqlite3.Connection, name: Any, sub_id: int | None = None) -> str:
    """O nome sem espaço nas pontas, se nenhum outro subtipo o tem."""
    nome = name.strip() if isinstance(name, str) else ""
    if not nome:
        raise ValueError("Dê um nome ao subtipo.")
    # Aqui, e não no SQL: o SQLite só ignora maiúsculas nas letras sem acento.
    for outro in tx.execute("SELECT id, name FROM base_subtypes"):
        if outro["id"] != sub_id and outro["name"].strip().casefold() == nome.casefold():
            raise NomeRepetido(f"Já existe um subtipo com esse nome: {outro['name'].strip()}.")
    return nome


def _avisos_da_leitura(lido: ResultadoIngestao) -> list[Aviso]:
    """O que entrou e o que ficou de fora, para conferir com o Excel."""
    n = lido.linhas
    avisos = [Aviso("LINHAS_LIDAS", INFO, f"{numero(n)} linha(s) importada(s).", n)]
    if lido.vazias:
        avisos.append(Aviso(
            "LINHAS_EM_BRANCO", INFO,
            f"{numero(lido.vazias)} linha(s) em branco no meio da planilha foram ignoradas.",
            lido.vazias, [{"linha": x} for x in lido.linhas_vazias]))
    sem_nome = sum(1 for titulo, _ in lido.colunas if not titulo.strip())
    if sem_nome > 0.3 * len(lido.colunas):
        avisos.append(Aviso(
            "CABECALHO_SUSPEITO", ALERTA,
            f"{sem_nome} de {len(lido.colunas)} colunas estão sem nome. Confira se a linha do "
            "cabeçalho está certa.", sem_nome))
    return avisos


def numeros_das_celulas(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: list[str], linhas: list[dict[str, Any]]
) -> dict[str, list[float | None]]:
    """{coluna: o número de cada linha}, só das que têm algum, lidos como ao conciliar."""
    out: dict[str, list[float | None]] = {}
    for c in colunas:
        lidos = [ler_valor(x[c]) for x in linhas]
        com_milhar = [ler_valor(x[c], ponto_milhar=True) for x in linhas]
        # Só "1.234" muda com o jeito da coluna, e descobrir o jeito exige ler a coluna inteira.
        if lidos != com_milhar and usa_ponto_milhar(con, tabela, c):
            lidos = com_milhar
        # "1E999" é infinito, que não cabe em JSON.
        numeros = [n if n is not None and math.isfinite(n) else None for n in lidos]
        if any(n is not None for n in numeros):
            out[c] = numeros
    return out


@dataclass(frozen=True)
class _Planilha:
    """As colunas de uma base, para achar as de outra que são as mesmas. Sem a `ABS` e a `Inverter`."""

    layout: tuple[str, ...]  # os títulos, na ordem; as que o app criou não entram
    por_titulo: Mapping[str, list[sqlite3.Row]]
    sem_titulo: list[sqlite3.Row]


def _planilha(colunas: Sequence[sqlite3.Row]) -> _Planilha:
    """`colunas` são as linhas de `base_columns` da base, na ordem."""
    por_titulo: dict[str, list[sqlite3.Row]] = defaultdict(list)
    for c in colunas:
        if c["derivada"] is None:
            por_titulo[str(c["excel_name"] or "").strip().casefold()].append(c)
    sem_titulo = por_titulo.pop("", [])
    return _Planilha(tuple(c.titulo for c in da_planilha(colunas)), por_titulo, sem_titulo)


def _ler_planilha(tx: sqlite3.Connection, base_id: int) -> _Planilha:
    return _planilha(tx.execute(
        "SELECT * FROM base_columns WHERE base_id=? ORDER BY col_index", (base_id,)).fetchall())


def _mesmas_colunas(
    la: _Planilha, daqui: _Planilha
) -> Iterator[tuple[list[sqlite3.Row], list[sqlite3.Row]]]:
    """Os grupos (de lá, daqui) de mesmo título. Mais de uma num grupo: o título se repete.

    A sem título só tem par se as planilhas têm exatamente os mesmos títulos, e é a do mesmo lugar:
    uma coluna que entra antes dela desloca o nome interno (`col_4`), que passa a ser de outra.
    """
    for titulo, aqui in daqui.por_titulo.items():
        yield la.por_titulo.get(titulo, []), aqui
    if any(la.layout) and la.layout == daqui.layout:
        for de_la, deste in zip(la.sem_titulo, daqui.sem_titulo):
            yield [de_la], [deste]


def _dinheiro_pelo_titulo(tx: sqlite3.Connection, de: int, para: int) -> list[int]:
    """As colunas de `para` que em `de` são dinheiro."""
    return [c["id"] for c in _que_viram_dinheiro(_ler_planilha(tx, de), _ler_planilha(tx, para))]


def _que_viram_dinheiro(la: _Planilha, daqui: _Planilha) -> list[sqlite3.Row]:
    """As colunas `daqui` que em `la` são dinheiro, já marcadas aqui ou não.

    Título repetido as mesmas vezes: a primeira com a primeira. Em número diferente não dá para saber
    qual é qual, e só vale o que vale para todas de lá. Marca na coluna errada muda a conciliação.
    """
    achadas: list[sqlite3.Row] = []
    for de_la, aqui in _mesmas_colunas(la, daqui):
        marcas = [bool(c["is_monetary"]) for c in de_la]
        if len(marcas) != len(aqui):
            marcas = [bool(marcas) and all(marcas)] * len(aqui)
        achadas += [c for c, dinheiro in zip(aqui, marcas) if dinheiro]
    return achadas


def _a_mesma_coluna(tx: sqlite3.Connection, de: int, para: int, coluna: str) -> str | None:
    """A de `para` que é a `coluna` de `de`, pela regra do dinheiro. None se não há, ou se o título se
    repete num dos lados: o nome interno serviria a outra ("Valor R$" e "Valor R%" dão o mesmo)."""
    for la, aqui in _mesmas_colunas(_ler_planilha(tx, de), _ler_planilha(tx, para)):
        if coluna in [c["sqlite_name"] for c in la]:
            return str(aqui[0]["sqlite_name"]) if len(la) == len(aqui) == 1 else None
    return None


def _dinheiro_pelo_nome_interno(tx: sqlite3.Connection, de: int, para: int) -> list[int]:
    return [r["id"] for r in tx.execute(
        "SELECT id FROM base_columns WHERE base_id=? AND derivada IS NULL AND sqlite_name IN "
        "(SELECT sqlite_name FROM base_columns WHERE base_id=? AND is_monetary=1 "
        "AND derivada IS NULL)", (para, de))]


def _copiar_dinheiro(
    tx: sqlite3.Connection, de: int, para: int, *, por: str = "excel_name", todas: bool = False
) -> int:
    """Marca em `para` as colunas que são dinheiro em `de`. Devolve quantas mudaram.

    As do app ficam fora dos dois lados: seguem a coluna de valor, e um "ABS" que veio da planilha
    não é o dele. `todas` conta também as já marcadas.
    """
    achar = _dinheiro_pelo_titulo if por == "excel_name" else _dinheiro_pelo_nome_interno
    return tx.executemany(
        f"UPDATE base_columns SET is_monetary=1 WHERE id=?{'' if todas else ' AND is_monetary=0'}",
        [(i,) for i in achar(tx, de, para)]).rowcount


class BasesService:
    def __init__(self, store: MetadataStore, data: DuckDBStore) -> None:
        self._store = store
        self._data = data
        self._avisos = AvisosService(store)

    # ------------------------------------------------------------------ create
    def create_bases(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        created: list[int] = []
        with self._store.tx() as con:
            for it in items:
                cur = con.execute(
                    "INSERT INTO bases (tipo, nome, periodo, arquivo_caminho, "
                    "header_linha_inicial, header_coluna_inicial, subtype, reference_base_id, "
                    # v2 não tem etapa de conversão separada (DuckDB lê o arquivo direto
                    # na ingestão) — a base já nasce pronta para ingerir. O frontend
                    # (congelado) usa conversion_status='READY' para liberar o botão
                    # "Ingerir" (era o status do worker xlsb→arrow da v1).
                    "conversion_status) VALUES (?,?,?,?,?,?,?,?, 'READY')",
                    (
                        it.get("tipo"), it.get("nome"), it.get("periodo"),
                        it.get("arquivo_caminho"),
                        int(it.get("header_linha_inicial") or 1),
                        int(it.get("header_coluna_inicial") or 1),
                        it.get("subtype"), it.get("reference_base_id"),
                    ),
                )
                created.append(int(cur.lastrowid or 0))
        return [self.get_base(bid) for bid in created]  # type: ignore[misc]

    # ------------------------------------------------------------------ read
    def list_bases(
        self, *, page: int = 1, page_size: int = 20,
        tipo: str | None = None, periodo: str | None = None, subtype: str | None = None,
    ) -> dict[str, Any]:
        where, params = [], []
        for col, val in (("tipo", tipo), ("periodo", periodo), ("subtype", subtype)):
            if val:
                where.append(f"{col} = ?")
                params.append(val)
        clause = (" WHERE " + " AND ".join(where)) if where else ""
        total = self._store.query_one(
            f"SELECT count(*) c FROM bases{clause}", tuple(params)
        )["c"]  # type: ignore[index]
        offset = (page - 1) * page_size
        podem_mudar = self._podem_mudar()
        rows = self._store.query_all(
            f"SELECT * FROM bases{clause} ORDER BY id DESC LIMIT ? OFFSET ?",
            tuple(params) + (page_size, offset),
        )
        data = self._enrich(rows, podem_mudar)
        avisos = self._avisos.resumir("base", [b["id"] for b in data])
        for base in data:
            base["aviso"] = avisos[base["id"]]["pior"]
        return {
            "data": data,
            "page": page, "pageSize": page_size,
            "total": total, "totalPages": ceil(total / page_size) if page_size else 0,
        }

    def get_base(self, base_id: int) -> dict[str, Any] | None:
        podem_mudar = self._podem_mudar()
        row = self._store.query_one("SELECT * FROM bases WHERE id = ?", (base_id,))
        if row is None:
            return None
        [base] = self._enrich([row], podem_mudar)
        base["rowCount"] = self._row_count(row["tabela_sqlite"])
        return base

    def get_columns(self, base_id: int) -> list[dict[str, Any]]:
        return titulos.colunas(self._store, base_id)

    def preview(self, base_id: int, limit: int = 50) -> dict[str, Any] | None:
        """As primeiras linhas, com as colunas e a coluna de valor da mesma versão da base."""
        sumida = None
        while True:
            with self._store.tx():
                row = self._store.query_one("SELECT * FROM bases WHERE id = ?", (base_id,))
                colunas = self.get_columns(base_id)
            if row is None:
                return None
            table = row["tabela_sqlite"]
            if not table:
                raise ValueError("base ainda não ingerida")
            if table == sumida:  # a limpeza apaga a tabela antes do cadastro
                _log.warning("Base %s sem a tabela %s, mas ainda cadastrada.", base_id, table)
                return None
            try:
                with self._data.ler() as con:
                    cur = con.execute(f'SELECT * FROM "{table}" LIMIT {int(limit)}')
                    columns = [d[0] for d in cur.description]
                    rows = [dict(zip(columns, rec)) for rec in cur.fetchall()]
                    numeros = numeros_das_celulas(con, table, columns, rows)
            except duckdb.CatalogException:
                sumida = table  # excluída ou reimportada depois da consulta acima: relê
                continue
            depois = self._store.query_one("SELECT versao FROM bases WHERE id = ?", (base_id,))
            if depois is None or depois["versao"] != row["versao"]:
                continue  # mudou no meio: as linhas podem não ser as destas colunas
            return {
                "versao": row["versao"], "coluna_valor": row["coluna_valor"],
                "linhas": row["linhas"], "colunas": colunas,
                "columns": columns, "rows": rows, "numeros": numeros,
            }

    # ------------------------------------------------------------------ ingest
    def enqueue_ingest(
        self, base_id: int, *, automatica: bool = False, reler: bool = False
    ) -> dict[str, Any] | None:
        return enqueue_ingest(self._store, base_id, automatica=automatica, reler=reler)

    def process_ingest(self, base_id: int) -> None:
        """Processador do job: ingere o arquivo no DuckDB e popula base_columns.

        Uma trava só, do cadastro ao último aviso: quem pediu algo sobre esta base durante a leitura
        espera, e age já sobre o arquivo novo.
        """
        with self._data.use() as con:
            self._ler(con, base_id)

    def _ler(self, con: duckdb.DuckDBPyConnection, base_id: int) -> None:
        base = self._store.query_one("SELECT * FROM bases WHERE id = ?", (base_id,))
        if base is None:
            raise ValueError(f"base {base_id} não encontrada")
        path = base["arquivo_caminho"]
        if not path:
            raise ValueError(f"base {base_id} sem arquivo_caminho")
        spec = IngestSpec(
            header_row=int(base["header_linha_inicial"] or 1),
            start_col=int(base["header_coluna_inicial"] or 1),
        )
        with self._store.tx() as tx:
            tx.execute("UPDATE bases SET leitura_vista=(SELECT max(id) FROM ingest_jobs "
                       "WHERE base_id=bases.id AND status <> 'PENDING') WHERE id=?", (base_id,))
        # Tabela nova a cada importação: a anterior pode ser de uma conciliação já feita.
        table = versoes.proxima_tabela(con, base_id)
        lido = ingest(con, path, table, spec)
        with self._store.tx() as tx:
            tx.execute("DELETE FROM base_columns WHERE base_id = ?", (base_id,))
            for idx, (excel, sqlite_name) in enumerate(lido.colunas):
                tx.execute(
                    "INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name, "
                    "is_monetary) VALUES (?,?,?,?,0)",
                    (base_id, idx, excel, sqlite_name),
                )
            tx.execute(
                "UPDATE bases SET tabela_sqlite=?, linhas=?, coluna_valor=NULL, "
                "conversion_status='READY', leituras=leituras+1, updated_at=datetime('now') "
                "WHERE id=?",
                (table, lido.linhas, base_id),
            )
            versoes.mudou(tx, base_id)
            # A de agora: ela pode ter sido trocada enquanto o arquivo era lido.
            referencia = tx.execute(
                "SELECT reference_base_id FROM bases WHERE id=?", (base_id,)).fetchone()[0]
            if referencia:
                _copiar_dinheiro(tx, referencia, base_id)
        versoes.limpar(self._store, self._data, base_id)
        avisos = _avisos_da_leitura(lido)
        # Reimportação mantém a escolha; base nova herda a do modelo de referência.
        if base["coluna_valor"] or not referencia:
            avisos += self._herdar_coluna_valor(base_id, base["coluna_valor"])
        else:
            avisos += self._herdar_da_referencia(base_id, int(referencia))
        self._avisos.registrar("base", base_id, avisos)

    # ------------------------------------------------------------------ patch
    def patch_base(self, base_id: int, body: dict[str, Any]) -> dict[str, Any] | None:
        """None se a base não existe. LookupError se a de referência não existe."""
        if self.get_base(base_id) is None:
            return None
        if body.get("reference_base_id"):
            self._exigir_referencia(body["reference_base_id"])
        fields, params = [], []
        for col in ("nome", "periodo", "header_linha_inicial", "header_coluna_inicial",
                    "subtype", "reference_base_id"):
            if col in body:
                fields.append(f"{col} = ?")
                params.append(body[col])
        if fields:
            with self._store.tx() as con:
                con.execute(
                    f"UPDATE bases SET {', '.join(fields)}, updated_at=datetime('now') WHERE id=?",
                    (*params, base_id),
                )
        return self.get_base(base_id)

    def _exigir_referencia(self, base_id: Any) -> None:
        """Outra janela pode ter excluído a base que ainda está na lista desta."""
        if not self.existe(base_id):
            raise LookupError("A base escolhida não existe mais.")

    def existe(self, base_id: Any) -> bool:
        return self._store.query_one("SELECT 1 FROM bases WHERE id = ?", (base_id,)) is not None

    def patch_column(self, base_id: int, col_id: int, is_monetary: Any) -> dict[str, Any] | None:
        """A coluna, com a `versao` em que a base ficou."""
        row = self._store.query_one(
            "SELECT * FROM base_columns WHERE id=? AND base_id=?", (col_id, base_id)
        )
        if row is None:
            return None
        val = 1 if (is_monetary in (1, True, "1", "true")) else 0
        with self._store.tx() as con:
            con.execute("UPDATE base_columns SET is_monetary=? WHERE id=?", (val, col_id))
            versoes.mudou(con, base_id)
            return dict(con.execute(
                "SELECT c.*, b.versao FROM base_columns c JOIN bases b ON b.id = c.base_id "
                "WHERE c.id=?", (col_id,)).fetchone())

    def reuse_monetary(self, base_id: int, opts: dict[str, Any]) -> dict[str, Any]:
        """Copia os flags is_monetary desta base para outras (mesmas colunas)."""
        self._exigir_referencia(base_id)
        match_col = "excel_name" if opts.get("matchBy") == "excel_name" else "sqlite_name"
        targets: list[int] = list(opts.get("targetBaseIds") or [])
        if opts.get("applyToSameTipo"):
            tipo = self._store.query_one("SELECT tipo FROM bases WHERE id=?", (base_id,))
            if tipo:
                targets += [
                    int(r["id"]) for r in self._store.query_all(
                        "SELECT id FROM bases WHERE tipo=? AND id<>?", (tipo["tipo"], base_id)
                    )
                ]
        details = []
        with self._store.tx() as con:
            for tid in sorted(set(targets)):
                updated = _copiar_dinheiro(
                    con, base_id, tid, por=match_col, todas=bool(opts.get("override")))
                if updated:
                    versoes.mudou(con, tid)
                details.append({"baseId": tid, "updated": updated})
        return {"success": True, "details": details}

    def parecida(self, base_id: int) -> dict[str, Any] | None:
        """A base de que sugerir copiar o formato: {id, nome, periodo}. None se não há, ou se a base
        não existe, não foi lida ou já tem referência.

        Entre as do mesmo lado e subtipo, de layout parecido, cuja cópia marcaria aqui alguma coluna:
        primeiro as de mesmo nome, que costumam ser do mesmo cliente, e nelas a de período mais novo.
        Não grava nada nem abre o DuckDB.
        """
        with self._store.tx():  # uma versão só entre as consultas
            base = self._store.query_one(
                "SELECT * FROM bases WHERE id=? AND tabela_sqlite IS NOT NULL", (base_id,))
            if base is None or self.existe(base["reference_base_id"]):
                return None
            servem = "tipo=? AND id<>? AND tabela_sqlite IS NOT NULL AND (?='' OR subtype=?)"
            quais = (base["tipo"], base_id, base["subtype"] or "", base["subtype"])
            outras = self._store.query_all(
                f"SELECT id, nome, periodo FROM bases WHERE {servem}", quais)
            # Numa consulta só: `base_columns` não tem índice, e cada uma a lê inteira.
            linhas = self._store.query_all(
                "SELECT * FROM base_columns WHERE base_id=? OR base_id IN "
                f"(SELECT id FROM bases WHERE {servem}) ORDER BY col_index", (base_id, *quais))
        colunas: dict[int, list[sqlite3.Row]] = defaultdict(list)
        for c in linhas:
            colunas[c["base_id"]].append(c)

        aqui = _planilha(colunas[base_id])
        if not any(aqui.layout):  # sem título nenhum, nada diz que as colunas são as mesmas
            return None
        def nome_de(b: sqlite3.Row) -> str:  # o nome do arquivo costuma trazer o mês
            return dobrar(sem_o_periodo(b["nome"] or "", b["periodo"]))

        nome = nome_de(base)

        def ordem(b: sqlite3.Row) -> tuple[bool, str, int]:
            return nome != "" and nome_de(b) == nome, normalizar_periodo(b["periodo"]) or "", b["id"]

        for outra in sorted(outras, key=ordem, reverse=True):
            la = _planilha(colunas[outra["id"]])
            if (any(c["is_monetary"] == 0 for c in _que_viram_dinheiro(la, aqui))
                    and parecidos(la.layout, aqui.layout)):
                return dict(outra)
        return None

    # ------------------------------------------------------------------ derived columns
    def create_derived(self, base_id: int, source_column: str, op: str) -> dict[str, Any]:
        op = op.upper()
        if op not in _DERIVED_OPS:
            raise ValueError(f"operação inválida: {op} (use ABS ou INVERTER)")
        base = self._store.query_one("SELECT * FROM bases WHERE id=?", (base_id,))
        if base is None or not base["tabela_sqlite"]:
            raise ValueError("base não ingerida")
        rows = self._row_count(base["tabela_sqlite"]) or 0
        if rows > _DERIVED_SYNC_MAX:
            with self._store.tx() as con:
                cur = con.execute(
                    "INSERT INTO derived_column_jobs (base_id, source_column, operation, status, "
                    "total_rows) VALUES (?,?,?, 'PENDING', ?)",
                    (base_id, source_column, op, rows),
                )
                job_id = int(cur.lastrowid or 0)
            return {"success": True, "background": True, "jobId": job_id, "rowCount": rows,
                    "message": "Derivação enfileirada"}
        target, ja_existia = colunas_valor.criar_manual(
            self._store, self._data, base_id, source_column, op)
        return {"success": True, "background": False, "column": target, "rowsUpdated": rows,
                "jaExistia": ja_existia}

    def process_derived(self, job: sqlite3.Row) -> None:
        base_id = int(job["base_id"])
        base = self._store.query_one("SELECT tabela_sqlite FROM bases WHERE id=?", (base_id,))
        if base and base["tabela_sqlite"]:
            criada, ja_existia = colunas_valor.criar_manual(
                self._store, self._data, base_id, job["source_column"], job["operation"])
            with self._store.tx() as con:
                con.execute(
                    "UPDATE derived_column_jobs SET target_column=?, ja_existia=? WHERE id=?",
                    (criada, int(ja_existia), job["id"]))

    # ------------------------------------------------------------------ coluna de valor
    def definir_coluna_valor(self, base_id: int, coluna: str) -> dict[str, Any] | None:
        """Define a coluna de valor e cria `ABS` e `Inverter`. None se a base não existe."""
        if self._store.query_one("SELECT 1 FROM bases WHERE id=?", (base_id,)) is None:
            return None
        colunas_valor.definir(self._store, self._data, base_id, coluna)
        return self.get_base(base_id)

    def sugerir_colunas_valor(self, base_id: int) -> list[str]:
        return colunas_valor.sugerir(self._store, self._data, base_id)

    def coluna_valor(self, base_id: int) -> dict[str, Any] | None:
        row = self._store.query_one(
            "SELECT coluna_valor, tabela_sqlite FROM bases WHERE id=?", (base_id,))
        if row is None:
            return None
        return {"coluna": row["coluna_valor"],
                "sugestoes": self.sugerir_colunas_valor(base_id) if row["tabela_sqlite"] else []}

    def _herdar_coluna_valor(self, base_id: int, coluna: str | None) -> list[Aviso]:
        if not coluna:
            return []
        if all(c["sqlite_name"] != coluna for c in self.get_columns(base_id)):
            return [Aviso(
                "COLUNA_VALOR_AUSENTE", ALERTA,
                f"A coluna de valor esperada ({coluna}) não existe nesta planilha. Escolha a "
                "coluna de valor para criar ABS e Inverter.", 1)]
        colunas_valor.definir(self._store, self._data, base_id, coluna)
        return []

    def _herdar_da_referencia(self, base_id: int, referencia: int) -> list[Aviso]:
        coluna = colunas_valor.atual(self._store, referencia)
        if not coluna:
            return []
        with self._store.tx() as tx:
            aqui = _a_mesma_coluna(tx, referencia, base_id, coluna)
        if aqui is None:
            titulo = next((str(c["excel_name"] or "").strip() for c in self.get_columns(referencia)
                           if c["sqlite_name"] == coluna), "")
            motivo = (
                f'"{titulo}", não existe nesta planilha, ou aparece mais de uma vez numa das duas.'
                if titulo else
                f'"{titulos.sem_titulo(coluna)}", só poderia ser reconhecida numa planilha com '
                "exatamente os mesmos títulos.")
            return [Aviso(
                "COLUNA_VALOR_AUSENTE", ALERTA,
                f"A coluna de valor da base de referência, {motivo} Escolha a coluna de valor para "
                "criar ABS e Inverter.", 1)]
        colunas_valor.definir(self._store, self._data, base_id, aqui)
        return []

    def list_derived_jobs(self, base_id: int) -> list[dict[str, Any]]:
        return [dict(r) for r in self._store.query_all(
            "SELECT * FROM derived_column_jobs WHERE base_id=? ORDER BY id DESC", (base_id,)
        )]

    def get_derived_job(self, job_id: int) -> dict[str, Any] | None:
        row = self._store.query_one("SELECT * FROM derived_column_jobs WHERE id=?", (job_id,))
        return dict(row) if row else None

    def delete_derived_job(self, base_id: int, job_id: int) -> bool:
        """Apaga o trabalho e os mais velhos da mesma cópia, que apareceriam no lugar dele.

        False se ele não existe nesta base. ValueError se ainda não terminou.
        """
        job = self.get_derived_job(job_id)
        if job is None or job["base_id"] != base_id:
            return False
        if job["status"] in EM_ANDAMENTO:
            raise ValueError("A cópia ainda está sendo criada.")
        with self._store.tx() as con:
            con.execute(
                "DELETE FROM derived_column_jobs WHERE base_id=? AND id<=? AND source_column=? "
                "AND operation=? AND status NOT IN (?, ?)",
                (base_id, job_id, job["source_column"], job["operation"], *EM_ANDAMENTO))
        return True

    # ------------------------------------------------------------------ subtypes
    def list_subtypes(self) -> list[dict[str, Any]]:
        return [dict(r) for r in self._store.query_all(f"{_SUBTIPOS} ORDER BY s.id")]

    def get_subtype(self, sub_id: int) -> dict[str, Any] | None:
        row = self._store.query_one(f"{_SUBTIPOS} WHERE s.id=?", (sub_id,))
        return dict(row) if row else None

    def create_subtype(self, name: Any) -> dict[str, Any]:
        """ValueError sem nome. NomeRepetido se outro já o tem."""
        with self._store.tx() as con:
            nome = _nome_do_subtipo(con, name)
            cur = con.execute("INSERT INTO base_subtypes (name) VALUES (?)", (nome,))
            return self.get_subtype(int(cur.lastrowid or 0))  # type: ignore[return-value]

    def update_subtype(self, sub_id: int, name: Any) -> dict[str, Any] | None:
        """Bases e chaves guardam o nome, e não o id: elas mudam junto, ou a chave deixaria de servir
        às bases sem ninguém dizer. A tabela e as colunas da base não mudam, nem a `versao` dela."""
        with self._store.tx() as con:
            antes = self.get_subtype(sub_id)
            if antes is None:
                return None
            nome = _nome_do_subtipo(con, name, sub_id)
            for tabela, coluna, onde, valor in (
                ("base_subtypes", "name", "id", sub_id),
                ("bases", "subtype", "subtype", antes["name"]),
                ("keys_definitions", "base_subtipo", "base_subtipo", antes["name"]),
            ):
                con.execute(
                    f"UPDATE {tabela} SET {coluna}=?, updated_at=datetime('now') WHERE {onde}=?",
                    (nome, valor))
            return self.get_subtype(sub_id)

    def delete_subtype(self, sub_id: int) -> dict[str, Any]:
        with self._store.tx() as con:
            con.execute("DELETE FROM base_subtypes WHERE id=?", (sub_id,))
        return {"success": True}

    # ------------------------------------------------------------------ delete
    def delete_base(self, base_id: int) -> dict[str, Any]:
        row = self._store.query_one(
            "SELECT arquivo_caminho FROM bases WHERE id = ?", (base_id,)
        )
        with self._store.tx() as con:
            con.execute("DELETE FROM base_columns WHERE base_id = ?", (base_id,))
            con.execute("DELETE FROM ingest_jobs WHERE base_id = ?", (base_id,))
            con.execute("DELETE FROM bases WHERE id = ?", (base_id,))
        versoes.limpar(self._store, self._data, base_id)
        if row:
            _delete_upload(row["arquivo_caminho"])
        self._avisos.apagar("base", base_id)
        return {"success": True}

    # ------------------------------------------------------------------ helpers
    def _podem_mudar(self) -> Callable[[int], bool]:
        """Se um trabalho em curso ainda pode criar colunas na base, ou trocar os valores dela.

        Pergunte antes de ler a base: ao contrário, o trabalho que termina no meio não aparece nem
        aqui nem nela. A conciliação vale para todas: quais são as dela depende também da regra.
        """
        em_curso = f"status IN ({', '.join('?' * len(EM_ANDAMENTO))})"
        concilia = self._store.query_one(
            f"SELECT 1 FROM jobs_conciliacao WHERE {em_curso} LIMIT 1", EM_ANDAMENTO) is not None
        destinos = {int(r["base_destino_id"]) for r in self._store.query_all(
            f"SELECT base_destino_id FROM atribuicao_runs WHERE {em_curso} "
            "AND update_original_base = 1", EM_ANDAMENTO)}
        return lambda base_id: concilia or base_id in destinos

    def _enrich(
        self, rows: list[sqlite3.Row], podem_mudar: Callable[[int], bool]
    ) -> list[dict[str, Any]]:
        """O cadastro com o estado da leitura, numa consulta só para todas as linhas."""
        ids = [int(r["id"]) for r in rows]
        jobs = {int(j["base_id"]): dict(j) for j in self._store.query_all(
            "SELECT * FROM ingest_jobs WHERE id IN (SELECT max(id) FROM ingest_jobs "
            f"WHERE base_id IN ({', '.join('?' * len(ids))}) GROUP BY base_id)", tuple(ids))}
        bases = []
        for row in rows:
            base = dict(row)
            base["rowCount"] = base.pop("linhas")
            base["periodoChave"] = normalizar_periodo(base["periodo"])
            job = jobs.get(int(row["id"]))
            base["ingest_job"] = job
            base["ingest_status"] = job["status"] if job else None
            base["ingest_in_progress"] = bool(job and job["status"] in EM_ANDAMENTO)
            base["pode_mudar"] = podem_mudar(int(row["id"]))
            bases.append(base)
        return bases

    def _row_count(self, table: str | None) -> int | None:
        if not table:
            return None
        with self._data.ler() as con:
            exists = con.execute(
                "SELECT 1 FROM information_schema.tables WHERE table_name = ?", (table,)
            ).fetchone()
            if not exists:
                return None
            return int(con.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0])
