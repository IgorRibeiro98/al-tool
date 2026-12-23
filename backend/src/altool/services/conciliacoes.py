"""ConciliacaoService — job de conciliação: create → run (engine) → metrics → resultado.

Amarra o modelo de job (jobs_conciliacao é a própria fila via `status`), as configs
denormalizadas e o engine `run_conciliacao` (Fases 2/3) num fluxo que o frontend consome
por polling. `process` é o processador chamado pelo JobWorker.
"""

from __future__ import annotations

import json
import os
from math import ceil
from pathlib import Path
from typing import Any, Callable

import re
import unicodedata

from ..domain.avisos import ALERTA, Aviso
from ..domain.chaves import normalizar_parte
from ..engine.conciliacao import KeyDef
from ..engine.data_store import DuckDBStore
from ..engine.export_combined import (
    BaseSheetMeta,
    SheetColumn,
    export_zip,
    normalize_sheets,
)
from ..engine.pipeline import CancelamentoConfig, EstornoConfig, run_conciliacao
from ..metadata.store import MetadataStore
from . import busca, colunas_valor, verificacao, versoes
from .avisos import AvisosService
from .configs import ConfigsService

TABLE = "jobs_conciliacao"

_MEDIA = {
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".zip": "application/zip",
}


# Campo do pedido → coluna do job.
_CAMPOS_DO_JOB = {
    "configConciliacaoId": "config_conciliacao_id",
    "configEstornoId": "config_estorno_id",
    "configCancelamentoId": "config_cancelamento_id",
    "configMapeamentoId": "config_mapeamento_id",
    "baseContabilId": "base_contabil_id_override",
    "baseFiscalId": "base_fiscal_id_override",
}


def _export_dir() -> Path:
    d = Path(os.environ.get("EXPORT_DIR") or (Path(os.environ.get("DATA_DIR", ".")) / "exports"))
    d.mkdir(parents=True, exist_ok=True)
    return d


class ConciliacaoService:
    def __init__(self, store: MetadataStore, data: DuckDBStore, configs: ConfigsService) -> None:
        self._store = store
        self._data = data
        self._configs = configs
        self._avisos = AvisosService(store)

    # ------------------------------------------------------------------ create
    def create_job(self, body: dict[str, Any]) -> dict[str, Any]:
        job = {coluna: _int_or_none(body.get(campo)) for campo, coluna in _CAMPOS_DO_JOB.items()}
        if not job["config_conciliacao_id"] or self._configs.get_conciliacao(
                job["config_conciliacao_id"]) is None:
            raise ValueError("configConciliacaoId inválido")
        self._conferir_regras(job)
        _config, *bases = self._config_e_bases(job)
        if all(self._importada(b) for b in bases):
            self._conferir_colunas(self._fotografar(job))
        with self._store.tx() as con:
            cur = con.execute(
                f"INSERT INTO {TABLE} (nome, status, {', '.join(job)}, pipeline_stage, "
                f"pipeline_progress) VALUES (?, 'PENDING', {'?, ' * len(job)}'queued', 0)",
                (body.get("nome"), *job.values()),
            )
            jid = int(cur.lastrowid or 0)
        return _publico(self._job(jid) or {})

    def _conferir_regras(self, job: Any) -> None:
        """Uma regra escolhida e excluída depois não pode ser ignorada em silêncio."""
        for coluna, obter, nome in (
            ("config_estorno_id", self._configs.get_estorno, "estorno"),
            ("config_cancelamento_id", self._configs.get_cancelamento, "cancelamento"),
            ("config_mapeamento_id", self._configs.get_mapeamento, "mapeamento"),
        ):
            if job[coluna] and obter(int(job[coluna])) is None:
                raise ValueError(f"A configuração de {nome} escolhida não existe mais.")

    def _conferir_colunas(self, foto: dict[str, Any]) -> None:
        """Levanta `ColunasAusentes` se a configuração usa coluna que a base não tem."""
        def faltas(tambem: Callable[[dict[str, Any]], set[str]]) -> list[str]:
            return verificacao.verificar_colunas(foto, *(
                {c["nome"] for c in foto[lado]["colunas"]} | tambem(foto[lado])
                | colunas_valor.previstas(self._store, foto[lado]["id"], foto[valor])
                for lado, valor in (("base_a", "valor_a"), ("base_b", "valor_b"))))

        def na_tabela(base: dict[str, Any]) -> set[str]:
            with self._data.use() as con:
                return {d[0] for d in con.execute(
                    f'SELECT * FROM "{base["tabela"]}" LIMIT 0').description}

        # A tabela pode ter colunas fora da lista (ABS de uma escolha anterior). Só a consulta em
        # caso de falta: o banco pode estar ocupado com outro trabalho.
        if faltas(lambda _b: set()) and (certas := faltas(na_tabela)):
            raise verificacao.ColunasAusentes(certas)

    # ------------------------------------------------------------------ process
    def process(self, job: Any) -> None:
        job_id = int(job["id"])
        self._conferir_regras(job)
        self._conferir_colunas(self._fotografar(job))
        # Antes da fotografia definitiva, para que ABS e Inverter façam parte dela.
        config, base_a_id, base_b_id = self._config_e_bases(job)
        for base_id, coluna in ((base_a_id, config["coluna_conciliacao_contabil"]),
                                (base_b_id, config["coluna_conciliacao_fiscal"])):
            colunas_valor.garantir(self._store, self._data, base_id, coluna)
        foto = self._fotografar(job)
        avisos = [*verificacao.aviso_mapeamento(foto.pop("mapeamentos_ignorados")),
                  *verificacao.aviso_inversao_dupla(foto)]
        with self._store.tx() as con:
            con.execute(f"UPDATE {TABLE} SET fotografia=? WHERE id=?",
                        (json.dumps(foto, ensure_ascii=False), job_id))

        e, c = foto["estorno"], foto["cancelamento"]
        result_table = f"conciliacao_result_{job_id}"
        with self._data.use() as con:
            feito = run_conciliacao(
                con,
                [KeyDef(k["id"], k["a"], k["b"], k["valores"]) for k in foto["chaves"]],
                value_col_a=foto["valor_a"], value_col_b=foto["valor_b"],
                inverter=foto["inverter"], limite=foto["limite"],
                estorno=EstornoConfig(**e) if e else None,
                cancelamento=CancelamentoConfig(**c) if c else None,
                table_a=foto["base_a"]["tabela"], table_b=foto["base_b"]["tabela"],
                result=result_table,
            )
        self._avisos.registrar("conciliacao", job_id, [*feito.avisos, *avisos])
        with self._store.tx() as con:
            con.execute(
                f"UPDATE {TABLE} SET pipeline_stage='done', pipeline_progress=100, "
                "result_table_name=?, updated_at=datetime('now') WHERE id=?",
                (result_table, job_id),
            )

    def _config_e_bases(self, job: Any) -> tuple[dict[str, Any], int, int]:
        config = self._configs.get_conciliacao(int(job["config_conciliacao_id"]))
        if config is None:
            raise ValueError("config de conciliação não encontrada")
        a = job["base_contabil_id_override"] or config["base_contabil_id"]
        b = job["base_fiscal_id_override"] or config["base_fiscal_id"]
        if not a or not b:
            raise ValueError("Escolha a base contábil e a base fiscal.")
        return config, int(a), int(b)

    def _fotografar(self, job: Any) -> dict[str, Any]:
        """Tudo o que a conciliação usa. O export lê daqui: mudar a base ou a configuração
        depois não altera um job já feito."""
        config, base_a_id, base_b_id = self._config_e_bases(job)
        base_a, base_b = self._foto_base(base_a_id), self._foto_base(base_b_id)

        chaves = _chaves(config["chaves_contabil"], config["chaves_fiscal"], base_a, base_b)
        if not chaves:
            raise ValueError("config sem chaves")
        e = (self._configs.get_estorno(int(job["config_estorno_id"]))
             if job["config_estorno_id"] else None)
        c = (self._configs.get_cancelamento(int(job["config_cancelamento_id"]))
             if job["config_cancelamento_id"] else None)
        mapeamentos, ignorados = verificacao.separar_mapeamento(
            self._mapping_pairs(job["config_mapeamento_id"]),
            *({c["nome"] for c in b["colunas"]} for b in (base_a, base_b)))
        return {
            "base_a": base_a, "base_b": base_b, "chaves": chaves,
            "valor_a": config["coluna_conciliacao_contabil"],
            "valor_b": config["coluna_conciliacao_fiscal"],
            "inverter": bool(config["inverter_sinal_fiscal"]),
            "limite": float(config["limite_diferenca_imaterial"] or 0),
            "estorno": e and {
                "col_a": e["coluna_a"], "col_b": e["coluna_b"],
                "col_soma": e["coluna_soma"]},
            "cancelamento": c and {
                "coluna": c["coluna_indicador"], "valor_cancelado": c["valor_cancelado"],
                "valor_nao_cancelado": c["valor_nao_cancelado"]},
            "mapeamentos": mapeamentos, "mapeamentos_ignorados": ignorados,
        }

    # ------------------------------------------------------------------ read
    def list_jobs(self, *, page: int = 1, page_size: int = 20, status: str | None = None) -> dict:
        where, params = ("", ())
        if status:
            where, params = (" WHERE status = ?", (status,))
        total = self._store.query_one(f"SELECT count(*) c FROM {TABLE}{where}", params)["c"]  # type: ignore[index]
        offset = (page - 1) * page_size
        rows = self._store.query_all(
            f"SELECT * FROM {TABLE}{where} ORDER BY id DESC LIMIT ? OFFSET ?",
            params + (page_size, offset),
        )
        return {
            "page": page, "pageSize": page_size, "total": total,
            "totalPages": ceil(total / page_size) if page_size else 0,
            "data": [_publico(dict(r)) for r in rows],
        }

    def get_with_metrics(self, job_id: int) -> dict[str, Any] | None:
        job = self._job(job_id)
        if job is None:
            return None
        return {"job": _publico(job), "metrics": self._metrics(job)}

    def resultado(
        self, job_id: int, *, page: int = 1, page_size: int = 50,
        status: str | None = None, search: str | None = None, search_column: str | None = None,
    ) -> dict[str, Any] | None:
        job = self._job(job_id)
        if job is None:
            return None
        table = job.get("result_table_name") or f"conciliacao_result_{job_id}"
        foto = json.loads(job["fotografia"]) if job.get("fotografia") else None
        colunas = busca.colunas_pesquisaveis(foto, _pares_do_comparativo(foto)) if foto else {}
        with self._data.use() as con:
            if not _table_exists(con, table):
                return {"page": page, "pageSize": page_size, "total": 0, "totalPages": 0,
                        "data": [], "keys": [], "searchColumns": []}
            cols = [d[0] for d in con.execute(f'SELECT * FROM "{table}" LIMIT 0').description]
            keys = [c for c in cols if re.fullmatch(r"CHAVE_\d+", c)]
            clauses, params = _filtro_de_status(status)
            ordem, p_ordem = "row_id, origem", []
            if search and search.strip():
                sql, p = busca.filtro(con, search, search_column, chaves=keys, colunas=colunas,
                                      foto=foto)
                clauses.append(sql)
                params += p
                # A chave exata primeiro; e as linhas de A e B do mesmo grupo ficam juntas.
                chaves = ", ".join(["chave_valor", *(f'"{k}"' for k in keys)])
                ordem = f"COALESCE(? IN ({chaves}), false) DESC, COALESCE({chaves}), origem, row_id"
                p_ordem = [normalizar_parte(search)]
            where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
            total = con.execute(f'SELECT count(*) FROM "{table}"{where}', params).fetchone()[0]
            offset = (page - 1) * page_size
            recs = con.execute(
                f'SELECT * FROM "{table}"{where} ORDER BY {ordem} LIMIT ? OFFSET ?',
                [*params, *p_ordem, page_size, offset],
            ).fetchall()
            # `chave`: identificador da chave que casou a linha (nome do contrato da v1 e do ZIP).
            data = [{**(row := dict(zip(cols, r))), "chave": row["key_id"]} for r in recs]
        return {
            "page": page, "pageSize": page_size, "total": total,
            "totalPages": ceil(total / page_size) if page_size else 0,
            "data": data, "keys": keys, "searchColumns": busca.opcoes(keys, colunas),
        }

    # ------------------------------------------------------------------ export
    def exportar(
        self, job_id: int, sheets: list[str] | None = None
    ) -> tuple[int, dict[str, Any]]:
        """Dispara/retorna o export. (404 sem job, 409 se não DONE, 200 se já existe, 202 senão).

        `sheets`: quais planilhas gerar (base_a/base_b/comparativo). Quando o usuário escolhe
        explicitamente, sempre regenera (a seleção pode ter mudado); sem seleção, reaproveita
        o arquivo já gerado.
        """
        job = self._job(job_id)
        if job is None:
            return 404, {"error": "job not found"}
        if job.get("status") != "DONE":
            return 409, {"error": "job not completed yet"}
        arq = job.get("arquivo_exportado")
        if sheets is None and arq and Path(arq).exists():
            return 200, {"path": arq, "filename": Path(arq).name}
        sel = normalize_sheets(sheets)
        with self._store.tx() as con:
            cur = con.execute(
                "INSERT INTO export_jobs (conciliacao_id, status, sheets) VALUES (?, 'PENDING', ?)",
                (job_id, json.dumps(sel)),
            )
            export_job_id = int(cur.lastrowid or 0)
            con.execute(
                f"UPDATE {TABLE} SET export_status='PENDING', export_progress=0, "
                "updated_at=datetime('now') WHERE id=?", (job_id,),
            )
        return 202, {"jobId": export_job_id, "status": "export_started", "sheets": sel}

    def process_export(self, export_row: Any) -> None:
        """Processador do export_job: gera o ZIP robusto (Base_A/B/Comparativo) e atualiza o job.

        Recupera a principal entrega da v1: três planilhas estilizadas (colunas originais),
        sendo o Comparativo A empilhada sobre B com o esquema de colunas da A.
        """
        job_id = int(export_row["conciliacao_id"])
        sheets = _parse_sheets(export_row)
        job = self._job(job_id)
        if job is None:
            raise ValueError("job de conciliação não encontrado")
        if job.get("fotografia"):
            foto = json.loads(job["fotografia"])
        else:  # job de versão anterior do app: só resta a configuração atual
            foto = self._fotografar(job)
            self._avisos.registrar("conciliacao", job_id, [Aviso(
                "JOB_SEM_FOTOGRAFIA", ALERTA,
                "Conciliação feita em versão anterior do app: o arquivo usa a base e a "
                "configuração de hoje. Se elas mudaram, rode a conciliação de novo.", 1)])
        meta_a = self._sheet_meta(foto["base_a"], foto["valor_a"])
        meta_b = self._sheet_meta(foto["base_b"], foto["valor_b"])
        key_ids = [k["id"] for k in foto["chaves"]]

        table = job.get("result_table_name") or f"conciliacao_result_{job_id}"
        out_path = _export_dir() / f"{_safe_filename(job.get('nome'), job_id)}.zip"
        self._set_export(job_id, "STARTING", 0)
        try:
            with self._data.use() as con:
                export_zip(
                    con, str(out_path), result_table=table, meta_a=meta_a, meta_b=meta_b,
                    key_ids=key_ids, mapping_pairs=_pares_do_comparativo(foto), sheets=sheets,
                    inverter=foto["inverter"],
                    progress=lambda code, pct: self._set_export(job_id, code, pct),
                )
        except Exception:
            self._set_export(job_id, "FAILED", None)
            raise
        with self._store.tx() as con:
            con.execute(
                f"UPDATE {TABLE} SET arquivo_exportado=?, export_status='READY', "
                "export_progress=100, updated_at=datetime('now') WHERE id=?",
                (str(out_path), job_id),
            )

    def export_status(self, job_id: int) -> dict[str, Any] | None:
        job = self._job(job_id)
        if job is None:
            return None
        return {
            "id": job_id, "export_status": job.get("export_status"),
            "export_progress": job.get("export_progress"),
            "arquivo_exportado": job.get("arquivo_exportado"),
        }

    def download_info(self, job_id: int) -> dict[str, Any] | None:
        job = self._job(job_id)
        arq = job.get("arquivo_exportado") if job else None
        if not arq or not Path(arq).exists():
            return None
        p = Path(arq)
        return {"path": str(p), "filename": p.name,
                "media_type": _MEDIA.get(p.suffix.lower(), "application/octet-stream")}

    def _set_export(self, job_id: int, status: str, progress: float | None) -> None:
        with self._store.tx() as con:
            con.execute(
                f"UPDATE {TABLE} SET export_status=?, export_progress=?, "
                "updated_at=datetime('now') WHERE id=?", (status, progress, job_id),
            )

    def delete(self, job_id: int) -> dict[str, Any]:
        job = self._job(job_id)
        table = (job or {}).get("result_table_name") or f"conciliacao_result_{job_id}"
        with self._data.use() as con:
            con.execute(f'DROP TABLE IF EXISTS "{table}"')
        with self._store.tx() as con:
            con.execute(f"DELETE FROM {TABLE} WHERE id = ?", (job_id,))
        self._avisos.apagar("conciliacao", job_id)
        if job and job.get("fotografia"):
            foto = json.loads(job["fotografia"])
            for lado in ("base_a", "base_b"):
                versoes.limpar(self._store, self._data, foto[lado]["id"])
        return {"success": True}

    # ------------------------------------------------------------------ helpers
    def _job(self, job_id: int) -> dict[str, Any] | None:
        row = self._store.query_one(f"SELECT * FROM {TABLE} WHERE id = ?", (job_id,))
        return dict(row) if row else None

    def _importada(self, base_id: int) -> bool:
        return self._store.query_one(
            "SELECT 1 FROM bases WHERE id=? AND tabela_sqlite <> ''", (base_id,)) is not None

    def _colunas(self, base_id: object) -> list[dict[str, Any]]:
        rows = self._store.query_all(
            "SELECT excel_name, sqlite_name, is_monetary, derivada FROM base_columns "
            "WHERE base_id = ? ORDER BY col_index ASC", (base_id,),
        )
        return [
            {"nome": str(r["sqlite_name"]), "monetaria": bool(r["is_monetary"]),
             "derivada": r["derivada"],
             "titulo": str(r["sqlite_name"] if r["excel_name"] is None else r["excel_name"])}
            for r in rows
        ]

    def _foto_base(self, base_id: Any) -> dict[str, Any]:
        row = self._store.query_one("SELECT nome, tabela_sqlite FROM bases WHERE id=?", (base_id,))
        if row is None:
            raise ValueError("Uma das bases da configuração foi excluída. Escolha outra.")
        nome, colunas = str(row["nome"] or f"Base {base_id}"), self._colunas(base_id)
        if not row["tabela_sqlite"] or not colunas:
            raise ValueError(f'A base "{nome}" ainda não foi importada.')
        return {"id": int(base_id), "nome": nome, "tabela": str(row["tabela_sqlite"]),
                "colunas": colunas}

    def _sheet_meta(self, base: dict[str, Any], coluna_valor: str) -> BaseSheetMeta:
        """Colunas da fotografia. O formato monetário é o atual, para o usuário poder corrigir."""
        atuais = {c["nome"]: c["monetaria"] for c in self._colunas(base["id"])}
        return BaseSheetMeta(table=base["tabela"], coluna_valor=coluna_valor, columns=[
            SheetColumn(sqlite_name=c["nome"], header=c["titulo"],
                        is_monetary=bool(c.get("derivada")) or atuais.get(c["nome"], c["monetaria"]))
            for c in base["colunas"]
        ])

    def _mapping_pairs(self, config_mapeamento_id: Any) -> list[tuple[str, str]]:
        """Pares (coluna_contabil, coluna_fiscal) do mapeamento."""
        if not config_mapeamento_id:
            return []
        m = self._configs.get_mapeamento(int(config_mapeamento_id))
        if m is None:
            return []
        pairs: list[tuple[str, str]] = []
        for item in m.get("mapeamentos") or []:
            ca = str(item.get("coluna_contabil") or "").strip()
            cf = str(item.get("coluna_fiscal") or "").strip()
            if ca and cf:
                pairs.append((ca, cf))
        return pairs

    def _metrics(self, job: dict[str, Any]) -> dict[str, Any]:
        table = job.get("result_table_name") or f"conciliacao_result_{job['id']}"
        with self._data.use() as con:
            if not _table_exists(con, table):
                return {"totalRows": 0, "byStatus": [], "byGroup": []}
            total = con.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0]
            by_status = [
                {"status": r[0], "count": r[1]}
                for r in con.execute(
                    f'SELECT status, count(*) FROM "{table}" GROUP BY status ORDER BY 2 DESC'
                ).fetchall()
            ]
            by_group = [
                {"grupo": r[0], "count": r[1]}
                for r in con.execute(
                    f'SELECT grupo, count(*) FROM "{table}" GROUP BY grupo ORDER BY 2 DESC'
                ).fetchall()
            ]
        return {"totalRows": total, "byStatus": by_status, "byGroup": by_group}


def _chaves(
    chaves_a: dict[str, list[str]], chaves_b: dict[str, list[str]],
    base_a: dict[str, Any], base_b: dict[str, Any],
) -> list[dict[str, Any]]:
    monetarias_a = {c["nome"] for c in base_a["colunas"] if c["monetaria"]}
    monetarias_b = {c["nome"] for c in base_b["colunas"] if c["monetaria"]}
    out = []
    for kid, cols_a in chaves_a.items():
        cols_b = chaves_b.get(kid) or cols_a
        if cols_a and cols_b:
            out.append({"id": kid, "a": cols_a, "b": cols_b, "valores": [
                a in monetarias_a or b in monetarias_b for a, b in zip(cols_a, cols_b)]})
    return out


def _pares_do_comparativo(foto: dict[str, Any]) -> list[tuple[str, str]]:
    """Colunas ligadas no Comparativo, da maior prioridade à menor: chaves, `ABS` e `Inverter`,
    e o mapeamento do usuário, que só acrescenta."""
    chaves = [par for k in foto["chaves"] for par in zip(k["a"], k["b"])]
    derivadas_b = {c["derivada"]: c["nome"] for c in foto["base_b"]["colunas"] if c.get("derivada")}
    derivadas = [(c["nome"], derivadas_b[c["derivada"]]) for c in foto["base_a"]["colunas"]
                 if c.get("derivada") in derivadas_b]
    return [*chaves, *derivadas, *((a, b) for a, b in foto["mapeamentos"])]


def _publico(job: dict[str, Any]) -> dict[str, Any]:
    """O job como a API devolve: sem a fotografia, que é grande e interna."""
    return {k: v for k, v in job.items() if k != "fotografia"}


def _parse_sheets(export_row: Any) -> list[str] | None:
    """Extrai a seleção de planilhas do export_row (JSON em `sheets`); ausente → None (todas)."""
    try:
        raw = export_row["sheets"]
    except (KeyError, IndexError, TypeError):
        return None
    if not raw:
        return None
    try:
        val = json.loads(raw) if isinstance(raw, str) else raw
    except (ValueError, TypeError):
        return None
    return list(val) if isinstance(val, list) else None


def _safe_filename(nome: object, job_id: int) -> str:
    """Nome de arquivo seguro a partir do nome do job (fiel à v1): sem acento/char inseguro.

    Remove diacríticos, mantém só [a-zA-Z0-9-_. espaço] e troca espaços por '_'. Vazio →
    `conciliacao_{job_id}`.
    """
    raw = str(nome).strip() if nome and str(nome).strip() else f"conciliacao_{job_id}"
    no_accents = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode("ascii")
    sanitized = re.sub(r"[^a-zA-Z0-9\-_. ]+", "", no_accents)
    sanitized = re.sub(r"\s+", "_", sanitized).strip("_")
    return sanitized or f"conciliacao_{job_id}"


def _int_or_none(v: object) -> int | None:
    if v in (None, "", "config"):
        return None
    try:
        return int(v)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _table_exists(con: Any, table: str) -> bool:
    return con.execute(
        "SELECT 1 FROM information_schema.tables WHERE table_name = ?", (table,)
    ).fetchone() is not None


def _filtro_de_status(status: str | None) -> tuple[list[str], list[object]]:
    if status == "__NULL__":
        return ["status IS NULL"], []
    return (["status = ?"], [status]) if status else ([], [])
