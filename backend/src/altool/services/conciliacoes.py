"""ConciliacaoService — job de conciliação: create → run (engine) → metrics → resultado.

Amarra o modelo de job (jobs_conciliacao é a própria fila via `status`), as configs
denormalizadas e o engine `run_conciliacao` (Fases 2/3) num fluxo que o frontend consome
por polling. `process` é o processador chamado pelo JobWorker.
"""

from __future__ import annotations

import json
import logging
import os
from math import ceil
from pathlib import Path
from typing import Any

import re
import sqlite3
import unicodedata

import duckdb

from ..domain.avisos import ALERTA, Aviso
from ..domain.chaves import normalizar_parte
from ..domain.periodo import normalizar_periodo
from ..engine.conciliacao import KeyDef
from ..engine.data_store import DuckDBStore
from ..engine.export_combined import (
    SHEET_A,
    SHEET_B,
    SHEET_COMBINED,
    BaseSheetMeta,
    SheetColumn,
    export_zip,
    normalize_sheets,
)
from ..engine.pipeline import CancelamentoConfig, EstornoConfig, run_conciliacao
from ..engine.uniao import Parte, unir_bases
from ..metadata.store import MetadataStore
from . import busca, colunas_valor, fotografia, notas, verificacao, versoes
from .avisos import AvisosService
from .conferencia_de_nomes import BaseLida, Conferencia, Criadas, Traducao
from .configs import ConfigsService
from .jobs import EM_ANDAMENTO, latest_job, mark
from .maintenance import apagar_exportado, apagar_pasta
from .pendencias import o_que_falta
from .sugestoes_de_nomes import sugerir
from .tela_atrasada import conferir as conferir_o_que_a_tela_mostrou

TABLE = "jobs_conciliacao"
_log = logging.getLogger(__name__)
# Os espaços impedem que seja o nome de uma coluna de verdade.
_INVERTER_DO_EXPORT = "inverter do export"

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
    # Quem cria é a exportação: excluir não pode depender de a pasta estar ao alcance.
    return Path(os.environ.get("EXPORT_DIR") or (Path(os.environ.get("DATA_DIR", ".")) / "exports"))


class ConciliacaoService:
    def __init__(self, store: MetadataStore, data: DuckDBStore, configs: ConfigsService) -> None:
        self._store = store
        self._data = data
        self._configs = configs
        self._avisos = AvisosService(store)
        self._fotos = fotografia.Fotografo(store, configs)
        self.nomes = Conferencia(store, data, self._fotos)

    # ------------------------------------------------------------------ create
    def create_job(self, body: dict[str, Any]) -> dict[str, Any]:
        """Com um `identificador` já usado, devolve a que ele criou. TelaAtrasada se algo mudou desde
        o que a tela mostrou (`mostrado`)."""
        # Conferir e criar na mesma transação: outra janela pode mudar a regra, ou repetir o pedido, no meio.
        with self._store.tx():
            return self._criar(body)

    def _criar(self, body: dict[str, Any]) -> dict[str, Any]:
        identificador = body.get("identificador") or None
        # A resposta da primeira vez pode ter se perdido.
        if identificador and (ja := self._store.query_one(
                f"SELECT id FROM {TABLE} WHERE identificador = ?", (identificador,))):
            return _publico(self._job(int(ja["id"])) or {})
        lido = self.ler_pedido(body)
        job = {k: v for k, v in lido.items() if k != "regra"}  # as colunas do job
        self._conferir_regras(lido)
        if self._fotos.importadas(lido):
            self._traduzida({**lido, "id": 0}, self._fotos.bases(lido))
        with self._store.tx() as con:
            cur = con.execute(
                f"INSERT INTO {TABLE} (nome, status, {', '.join(job)}, identificador, pipeline_stage, "
                f"pipeline_progress) VALUES (?, 'PENDING', {'?, ' * len(job)}?, 'queued', 0)",
                (body.get("nome"), *job.values(), identificador),
            )
            jid = int(cur.lastrowid or 0)
        return _publico(self._job(jid) or {})

    def ler_pedido(self, body: dict[str, Any]) -> dict[str, Any]:
        """O job que o corpo pede, ainda sem gravar, com a regra de conciliação em `regra`.

        TelaAtrasada se algo mudou desde o que a tela mostrou (`mostrado`).
        """
        job: dict[str, Any] = {
            coluna: _int_or_none(body.get(campo)) for campo, coluna in _CAMPOS_DO_JOB.items()}
        job["etapas"] = _etapas_pedidas(body.get("etapas"), job)
        for lado, campo, uma in (("bases_a", "basesContabeis", "base_contabil_id_override"),
                                 ("bases_b", "basesFiscais", "base_fiscal_id_override")):
            ids = [int(i) for i in body.get(campo) or []]
            if len(set(ids)) < len(ids):
                raise ValueError("A mesma base foi escolhida duas vezes.")
            job[lado] = json.dumps(ids) if len(ids) > 1 else None
            if ids:
                job[uma] = ids[0]
        lido = self._fotos.com_regra(job)
        if mostrado := body.get("mostrado"):
            conferir_o_que_a_tela_mostrou(self._store, mostrado, self._regras_usadas(lido), [
                int(i) for campo in ("basesContabeis", "basesFiscais") for i in body.get(campo) or []])
        return lido

    def conferir_nomes(self, body: dict[str, Any]) -> dict[str, Any]:
        """O que mudou de nome nas bases do pedido (`Conferencia.conferir`). Não grava nada."""
        with self._store.tx():  # uma versão só das regras e das bases
            conferencia, a_sugerir = self.nomes.conferir(*self._para_conferir(body))
        sugerir(self._store, self._data, a_sugerir)  # fora da transação: as outras telas não esperam
        return conferencia

    def confirmar_nomes(self, body: dict[str, Any]) -> dict[str, Any]:
        """Guarda os nomes em `confirmadas` e devolve a nova conferência.

        TelaAtrasada ou ValueError se algo não serve; aí, nada é gravado.
        """
        # Como em `create_job`: outra janela pode mudar a regra ou a base no meio.
        with self._store.tx():
            job, bases = self._para_conferir(body)
            self.nomes.confirmar(job, bases, body.get("confirmadas") or [])
            conferencia, a_sugerir = self.nomes.conferir(job, bases)
        sugerir(self._store, self._data, a_sugerir)
        return conferencia

    def _para_conferir(
        self, body: dict[str, Any]
    ) -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]]]:
        job = self.ler_pedido(body)
        self._conferir_regras(job)  # antes: `usos` não vê falta em etapa de regra excluída
        return job, self._fotos.bases(job, so_lidas=True)

    def regras_que_servem(self, a: list[int], b: list[int]) -> dict[str, list[int]]:
        """Por etapa, as regras ativas que acham todas as colunas nas bases marcadas de cada lado.

        Primeiro as usadas por último. Base que não existe ou não foi lida não conta. Não grava nada
        nem lê valores: a tela pergunta a cada base marcada.
        """
        with self._store.tx():  # uma versão só das regras e das bases
            # Cada base é lida uma vez, e não uma por regra.
            de_a, de_b = ([self.nomes.ler(x) for x in self._fotos.lidas(ids)] for ids in (a, b))
            # O estorno é feito só na Base A, e o cancelamento só na B.
            por_etapa = {
                fotografia.CONCILIACAO: {"base_a": de_a, "base_b": de_b} if de_a and de_b else {},
                fotografia.ESTORNO: {"base_a": de_a} if de_a else {},
                fotografia.CANCELAMENTO: {"base_b": de_b} if de_b else {}}
            return {etapa: [i for i in self._da_usada_por_ultimo(etapa)
                            if self._serve(etapa, i, bases)] if bases else []
                    for etapa, bases in por_etapa.items()}

    def _da_usada_por_ultimo(self, etapa: str) -> list[int]:
        """As regras ativas da etapa; as que nenhuma conciliação terminada usou nela, no fim."""
        campo = f"config_{etapa}_id"
        usos = {j[campo]: j["id"] for r in self._store.query_all(
            f"SELECT id, etapas, {', '.join(f'config_{e}_id' for e in fotografia.ETAPAS)} "
            f"FROM {TABLE} WHERE status = 'DONE' ORDER BY id")
            if etapa in _etapas_gravadas(j := dict(r))}
        ativa = "" if etapa == fotografia.CONCILIACAO else " WHERE coalesce(ativa, 1)"
        ids = [int(r["id"]) for r in self._store.query_all(
            f"SELECT id FROM configs_{etapa}{ativa}")]
        return sorted(ids, key=lambda i: (usos.get(i, 0), i), reverse=True)

    def _serve(self, etapa: str, regra: int, bases: dict[str, list[BaseLida]]) -> bool:
        """A regra, sozinha, serve a estas bases? A estragada não serve, e não derruba as outras.

        Falha do banco sobe: a lista sairia pela metade, como se as outras regras não servissem.
        """
        try:
            job = self._fotos.com_regra({
                "etapas": json.dumps([etapa]),
                **{f"config_{e}_id": regra if e == etapa else None for e in fotografia.ETAPAS},
                "config_mapeamento_id": None})
            try:
                self._conferir_regras(job)
            except ValueError:  # incompleta: não há o que registrar
                return False
            if etapa == fotografia.CONCILIACAO and not job["regra"]["chaves_contabil"]:
                return False
            return self.nomes.serve(job, bases)
        except (duckdb.Error, sqlite3.Error):
            raise
        except Exception as e:  # a mensagem pode ter dado do cliente
            _log.warning("Regra de %s %s fora das que servem (%s)", etapa, regra, type(e).__name__)
            return False

    def _regras_usadas(self, job: Any) -> dict[str, dict[str, Any] | None]:
        """As das etapas do job, como estão agora. None: não existe mais."""
        etapas = fotografia.etapas(job)
        obter = {"estorno": self._configs.get_estorno, "cancelamento": self._configs.get_cancelamento,
                 "mapeamento": self._configs.get_mapeamento}
        return {**({"conciliacao": job["regra"]} if "regra" in job else {}),
                **{tipo: ler(int(i)) for tipo, ler in obter.items()
                   if (i := job[f"config_{tipo}_id"])
                   and ("conciliacao" if tipo == "mapeamento" else tipo) in etapas}}

    def _conferir_regras(self, job: Any) -> None:
        """Uma regra escolhida e excluída depois não pode ser ignorada em silêncio."""
        etapas = fotografia.etapas(job)
        lida = job.get("regra")
        for regra, obter, nome in (
            ("conciliacao", lambda i: lida if "regra" in job else self._configs.get_conciliacao(i),
             "conciliação"),
            ("estorno", self._configs.get_estorno, "estorno"),
            ("cancelamento", self._configs.get_cancelamento, "cancelamento"),
            ("mapeamento", self._configs.get_mapeamento, "mapeamento"),
        ):
            config_id = job[f"config_{regra}_id"]
            if not config_id and regra in etapas:
                raise ValueError(f"Escolha a configuração de {nome}.")
            if config_id and obter(int(config_id)) is None:
                raise ValueError(f"A configuração de {nome} escolhida não existe mais.")
        if lida:
            verificacao.conferir_chaves(lida["chaves_contabil"], lida["chaves_fiscal"])

    def _traduzida(
        self, job: Any, bases: dict[str, list[dict[str, Any]]], criadas: Criadas | None = None
    ) -> tuple[dict[str, Any], Traducao]:
        """A fotografia com os nomes destas bases. ValueError se elas não servem à regra.

        Sem `criadas` é a prévia, com o nome previsto das colunas que `Conferencia.preparar` vai
        criar. Com elas, é a definitiva, e toda coluna já tem de existir.
        """
        with self._store.tx():  # uma versão só das regras e dos nomes
            traducao = self.nomes.traduzir(job, bases, criadas or {})
            if traducao.impedimento:
                raise ValueError(traducao.impedimento)
            foto = self._fotos.montar(
                job, bases, nomes=traducao.nomes, fora_do_mapeamento=traducao.fora_do_mapeamento)
            foto["nomes"] = traducao.trocas
            self._conferir_colunas(job, bases, traducao, definitiva=criadas is not None)
        return foto, traducao

    def _conferir_colunas(
        self, job: Any, bases: dict[str, list[dict[str, Any]]], traducao: Traducao, *,
        definitiva: bool,
    ) -> None:
        """Levanta `ColunasAusentes` se a configuração usa coluna que alguma base não tem.

        Quem diz é a tradução, por base e com os nomes da regra: a base ter uma coluna com o nome
        usado na fotografia não basta. Antes da `definitiva`, vale também a que vai ser criada
        quando a rodada começar.
        """
        com_a_regra = self._fotos.montar(job, bases)

        def conferir(lado: str, base: dict[str, Any]) -> list[verificacao.Falta]:
            onde = (lado, base["id"])
            tem = traducao.atendidas[onde] | (set() if definitiva else traducao.prometidas[onde])
            return verificacao.faltas_da_base(
                com_a_regra, lado, base["id"], fotografia.rotulo_da_base(base), tem,
                self._fotos.titulos_da_regra(job, lado), traducao.sem_titulo.get(lado, {}))

        if faltas := [f for lado in fotografia.LADOS for b in bases[lado] for f in conferir(lado, b)]:
            raise verificacao.ColunasAusentes(faltas)

    # ------------------------------------------------------------------ process
    def process(self, job: Any) -> None:
        job_id = int(job["id"])
        job = self._fotos.com_regra(job)
        self._conferir_regras(job)
        result_table = f"conciliacao_result_{job_id}"
        # A trava começa antes de ver quais são as tabelas: outra janela pode trocá-las ou apagá-las.
        with self._data.use() as con:
            if not self.existe(job_id):  # excluída enquanto se esperava: ninguém apagaria o que se criasse
                raise ValueError("A conciliação foi excluída.")
            bases = self._fotos.bases(job)
            _, prevista = self._traduzida(job, bases)
            # Antes da fotografia definitiva, para que ABS e Inverter façam parte dela.
            criadas = self.nomes.preparar(bases, prevista)
            bases = self._fotos.bases(job)
            foto, _ = self._traduzida(job, bases, criadas)
            avisos = [*verificacao.aviso_mapeamento(foto.pop("mapeamentos_ignorados"),
                                                    foto.pop("mapeamentos_sem_titulo")),
                      *verificacao.aviso_inversao_dupla(foto),
                      *verificacao.avisos_de_varias_bases(foto, bases)]
            with self._store.tx() as tx:
                tx.execute(f"UPDATE {TABLE} SET fotografia=? WHERE id=?",
                           (json.dumps(foto, ensure_ascii=False), job_id))

            a, b, e, c = foto["base_a"], foto["base_b"], foto["estorno"], foto["cancelamento"]
            for lado in fotografia.LADOS:
                if len(bases[lado]) > 1:
                    valores = {x["nome"] for x in foto[lado]["colunas"] if x["monetaria"]} | {
                        foto["valor_a" if lado == "base_a" else "valor_b"],
                        *([e["col_soma"]] if e and lado == "base_a" else [])}
                    unir_bases(con, [Parte(x["id"], x["nome"], x["periodo"], x["tabela"])
                                     for x in bases[lado]], foto[lado]["tabela"], valores)
            feito = run_conciliacao(
                con,
                [KeyDef(k["id"], k["a"], k["b"], k["valores"]) for k in foto["chaves"]],
                value_col_a=foto["valor_a"], value_col_b=foto["valor_b"],
                inverter=foto["inverter"], limite=foto["limite"],
                estorno=EstornoConfig(**e) if e else None,
                cancelamento=CancelamentoConfig(**c) if c else None,
                table_a=a and a["tabela"], table_b=b and b["tabela"],
                result=result_table, conciliar=fotografia.CONCILIACAO in foto["etapas"],
                etapa=lambda nome: self._set_etapa(job_id, nome),
            )
            try:
                resumo = json.dumps(notas.contar(con, result_table), ensure_ascii=False)
            except Exception as erro:  # a contagem é acessória; a mensagem pode ter dado do cliente
                _log.warning("Conciliação %s: contagem não gravada (%s)",
                             job_id, type(erro).__name__)
                resumo = None
            # Ainda com a trava: a exclusão, que espera por ela, apaga também os avisos.
            self._avisos.registrar("conciliacao", job_id, [*feito.avisos, *avisos])
            with self._store.tx() as tx:
                tx.execute(
                    f"UPDATE {TABLE} SET pipeline_stage='done', pipeline_progress=100, "
                    "result_table_name=?, resumo=?, updated_at=datetime('now') WHERE id=?",
                    (result_table, resumo, job_id),
                )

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
        jobs = [dict(r) for r in rows]
        bases = self._bases_da_lista(jobs)
        avisos = self._avisos.resumir("conciliacao", [j["id"] for j in jobs])
        return {
            "page": page, "pageSize": page_size, "total": total,
            "totalPages": ceil(total / page_size) if page_size else 0,
            "data": [{**_publico(j), "bases": bases[j["id"]],
                      "avisos": avisos[j["id"]]["quantidade"]} for j in jobs],
        }

    def _bases_da_lista(self, jobs: list[dict[str, Any]]) -> dict[int, dict[str, list[Any]]]:
        """Por job, as bases de cada lado. Antes de rodar, faltando uma, o lado fica vazio."""
        rodaram = {job["id"] for job in jobs if job["fotografia"]}
        return {i: {x: [] if excluidas[x] and i not in rodaram else bases[x] for x in "ab"}
                for i, (bases, excluidas) in self._bases_dos_jobs(jobs).items()}

    def _bases_dos_jobs(
        self, jobs: list[dict[str, Any]]
    ) -> dict[int, tuple[dict[str, list[Any]], dict[str, list[int]]]]:
        """Por job, (as bases de cada lado, os ids das que foram excluídas).

        As bases são as da fotografia, também as excluídas, ou, antes de rodar, as de hoje.
        `linhas` é sempre a de hoje; None se a base foi excluída ou ainda não foi contada. Um job
        estragado fica com os lados vazios; não derruba a lista.
        """
        out: dict[int, dict[str, list[Any]]] = {j["id"]: {"a": [], "b": []} for j in jobs}
        ids: dict[int, dict[str, list[int]]] = {j["id"]: {"a": [], "b": []} for j in jobs}
        for job in jobs:
            try:
                if job["fotografia"]:
                    out[job["id"]] = bases = _bases_da_foto(json.loads(job["fotografia"]))
                    ids[job["id"]] = {x: [b["id"] for b in bases[x]] for x in "ab"}
                else:
                    previstas = self._fotos.ids(job, tolerante=True)
                    ids[job["id"]] = {x: previstas[f"base_{x}"] for x in "ab"}
            except Exception as e:
                _log.warning("Conciliação %s sem as bases na lista (%s)",
                             job["id"], type(e).__name__)
        hoje = self._bases_de_hoje(
            [i for lados in ids.values() for lado in lados.values() for i in lado])
        for job in jobs:
            lados = out[job["id"]]
            if not job["fotografia"]:
                for x in "ab":
                    lados[x] = [{"id": i, "nome": hoje[i]["nome"], "periodo": hoje[i]["periodo"]}
                                for i in ids[job["id"]][x] if i in hoje]
            _completar_periodo(lados, hoje)
            for base in (*lados["a"], *lados["b"]):
                base["linhas"] = hoje[base["id"]]["linhas"] if base["id"] in hoje else None
        return {j: (out[j], {x: [i for i in lados[x] if i not in hoje] for x in "ab"})
                for j, lados in ids.items()}

    def _bases_de_hoje(self, ids: list[int]) -> dict[int, dict[str, Any]]:
        """O cadastro atual das que ainda existem, em uma consulta."""
        unicos = tuple(set(ids))
        if not unicos:
            return {}
        return {r["id"]: {"nome": str(r["nome"] or f"Base {r['id']}"),
                          "periodo": r["periodo"] or None, "linhas": r["linhas"]}
                for r in self._store.query_all(
                    "SELECT id, nome, periodo, linhas FROM bases "
                    f"WHERE id IN ({', '.join('?' * len(unicos))})", unicos)}

    def pendencias(self) -> list[dict[str, Any]]:
        """O que falta conciliar (`o_que_falta`). Só o SQLite: o DuckDB pode estar ocupado."""
        lendo = {r["base_id"] for r in self._store.query_all(
            f"SELECT base_id FROM ingest_jobs WHERE status IN {EM_ANDAMENTO}")}
        bases = [
            {"id": r["id"], "tipo": r["tipo"], "nome": str(r["nome"] or f"Base {r['id']}"),
             "periodo": r["periodo"], "linhas": r["linhas"],
             "pronta": bool(r["tabela_sqlite"]) or r["id"] in lendo}
            for r in self._store.query_all(
                "SELECT id, tipo, nome, periodo, linhas, tabela_sqlite FROM bases")]
        jobs = [dict(r) for r in self._store.query_all(
            f"SELECT * FROM {TABLE} WHERE status IN {('DONE', *EM_ANDAMENTO)}")]
        jobs = [j for j in jobs if fotografia.CONCILIACAO in _etapas_gravadas(j)]
        das_rodadas = self._bases_da_lista(jobs)
        hoje = {b["id"]: b["periodo"] for b in bases}
        concluidas: list[dict[str, list[Any]]] = []
        em_andamento: list[dict[str, list[Any]]] = []
        for job in jobs:
            # A pessoa pode ter corrigido o período; o da fotografia vale para a base excluída.
            (concluidas if job["status"] == "DONE" else em_andamento).append(
                {x: [hoje.get(b["id"], b["periodo"]) for b in das_rodadas[job["id"]][x]]
                 for x in "ab"})
        return o_que_falta(bases, concluidas, em_andamento=em_andamento)

    def existe(self, job_id: int) -> bool:
        return self._store.query_one(f"SELECT 1 FROM {TABLE} WHERE id = ?", (job_id,)) is not None

    def get_with_metrics(self, job_id: int) -> dict[str, Any] | None:
        job = self._job(job_id)
        if job is None:
            return None
        lados, excluidas = self._bases_dos_jobs([job])[job_id]
        bases = {lado: [{k: v for k, v in b.items() if k != "linhas"} for b in do_lado]
                 for lado, do_lado in lados.items()}
        return {"job": {**_publico(job), **self._nomes_das_regras(job), "bases": bases,
                        "basesExcluidas": excluidas, "nomes": _nomes_trocados(job)},
                "metrics": self._metrics(job)}

    def _nomes_das_regras(self, job: dict[str, Any]) -> dict[str, str | None]:
        """O nome de hoje. None: a rodada não usou a regra (sem id no job) ou ela foi excluída."""
        nomes: dict[str, str | None] = {}
        for regra, obter in (
            ("conciliacao", self._configs.get_conciliacao),
            ("estorno", self._configs.get_estorno),
            ("cancelamento", self._configs.get_cancelamento),
            ("mapeamento", self._configs.get_mapeamento),
        ):
            config_id = job[f"config_{regra}_id"]
            config = obter(int(config_id)) if config_id else None
            nomes[f"config_{regra}_nome"] = config["nome"] if config else None
        return nomes

    def resultado(
        self, job_id: int, *, page: int = 1, page_size: int = 50,
        status: str | None = None, search: str | None = None, search_column: str | None = None,
    ) -> dict[str, Any] | None:
        job = self._job(job_id)
        if job is None:
            return None
        table = job.get("result_table_name") or f"conciliacao_result_{job_id}"
        foto = json.loads(job["fotografia"]) if job.get("fotografia") else None
        colunas = busca.colunas_pesquisaveis(foto, fotografia.pares_ligados(foto)) if foto else {}
        with self._data.ler() as con:
            # Job em andamento não mostra resultado, mesmo que a tabela já exista.
            if job["status"] in EM_ANDAMENTO or not _table_exists(con, table):
                return {"page": page, "pageSize": page_size, "total": 0, "totalPages": 0,
                        "data": [], "keys": [], "searchColumns": [], "rowColumns": []}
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
            if foto:
                _por_periodo(con, foto, data)
        return {
            "page": page, "pageSize": page_size, "total": total,
            "totalPages": ceil(total / page_size) if page_size else 0,
            "data": data, "keys": keys, "searchColumns": busca.opcoes(keys, colunas),
            "rowColumns": _colunas_da_linha(foto),
        }

    def notas(self, job_id: int, **filtros: Any) -> dict[str, Any] | None:
        """O resultado por nota (`notas.listar`). None: o job ou o resultado dele não existe mais."""
        job = self._job(job_id)
        if job is None:
            return None
        table = job.get("result_table_name") or f"conciliacao_result_{job_id}"
        foto = json.loads(job["fotografia"]) if job.get("fotografia") else None
        vazia = notas.vazia(**filtros)
        with self._data.ler() as con:
            # Job em andamento não mostra resultado, mesmo que a tabela já exista.
            if job["status"] in EM_ANDAMENTO:
                return vazia
            if not _table_exists(con, table):
                return None if job["status"] == "DONE" else vazia
            try:
                return notas.listar(con, tabela=table, foto=foto, **filtros)
            except duckdb.CatalogException as e:  # o resultado existe, a tabela de uma base não
                _log.warning("Conciliação %s sem uma das tabelas dela: %s", job_id, e)
                return None

    def nota(self, job_id: int, nota_id: str, **colunas: Any) -> dict[str, Any] | None:
        """Uma nota com o detalhe (`notas.uma`). None: não há o que abrir."""
        job = self._job(job_id)
        if job is None or job["status"] in EM_ANDAMENTO:
            return None
        table = job.get("result_table_name") or f"conciliacao_result_{job_id}"
        foto = json.loads(job["fotografia"]) if job.get("fotografia") else None
        with self._data.ler() as con:
            if not _table_exists(con, table):
                return None
            try:
                return notas.uma(con, tabela=table, foto=foto, nota_id=nota_id, **colunas)
            except duckdb.CatalogException as e:  # o resultado existe, a tabela de uma base não
                _log.warning("Conciliação %s sem uma das tabelas dela: %s", job_id, e)
                return None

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
        if sheets is None and arq and os.path.exists(arq):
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
        antiga = not job.get("fotografia")
        if not antiga:
            foto = json.loads(job["fotografia"])
        else:  # job de versão anterior do app: só resta a configuração atual
            foto = self._fotos.montar(
                self._fotos.com_regra(job, como_antes=True), sem_fotografia=True)
            self._avisos.registrar("conciliacao", job_id, [Aviso(
                "JOB_SEM_FOTOGRAFIA", ALERTA,
                "Conciliação feita em versão anterior do app: o arquivo usa a base e a "
                "configuração de hoje. Se elas mudaram, rode a conciliação de novo.", 1)])
        conciliou = bool(foto["valor_a"] and foto["valor_b"])
        meta_a, meta_b = (foto[lado] and self._sheet_meta(foto[lado], foto[valor], conciliou)
                          for lado, valor in (("base_a", "valor_a"), ("base_b", "valor_b")))
        table = job.get("result_table_name") or f"conciliacao_result_{job_id}"
        pasta = _export_dir() / str(job_id)
        out_path = pasta / f"{_safe_filename(job.get('nome'), job_id)}.zip"
        self._set_export(job_id, "STARTING", 0)
        # A trava vai até o caminho gravado: a exclusão vê o arquivo ou a exportação vê que sumiu.
        with self._data.use() as con:
            job = self._job(job_id)
            if job is None:
                raise ValueError("job de conciliação não encontrado")
            try:
                # Sem fotografia, a regra pode ter mudado de chaves desde a rodada: valem as
                # colunas que o resultado tem.
                key_ids = (_chaves_do_resultado(con, table) if antiga
                           else [k["id"] for k in foto["chaves"]])
                export_zip(
                    con, str(out_path), result_table=table, meta_a=meta_a, meta_b=meta_b,
                    key_ids=key_ids, mapping_pairs=fotografia.pares_ligados(foto),
                    sheets=_planilhas(foto, key_ids, sheets),
                    inverter=foto["inverter"],
                    progress=lambda code, pct: self._set_export(job_id, code, pct),
                )
            except Exception as e:
                # O motivo primeiro: a tela pode consultar entre uma gravação e a outra.
                mark(self._store, "export_jobs", int(export_row["id"]), "FAILED", str(e) or "erro")
                self._set_export(job_id, "FAILED", None)
                raise
            with self._store.tx() as tx:
                tx.execute(
                    f"UPDATE {TABLE} SET arquivo_exportado=?, export_status='READY', "
                    "export_progress=100, updated_at=datetime('now') WHERE id=?",
                    (str(out_path), job_id),
                )
            anterior = job.get("arquivo_exportado")
            if anterior:
                apagar_exportado(self._store, Path(anterior), _export_dir())

    def export_status(self, job_id: int) -> dict[str, Any] | None:
        job = self._job(job_id)
        if job is None:
            return None
        status, progresso, erro = job["export_status"], job["export_progress"], None
        ultima = latest_job(self._store, "export_jobs", "conciliacao_id", job_id)
        if ultima and ultima["status"] == "FAILED":
            # Se falhou antes de começar, ou o app fechou antes, a conciliação ainda diz "na fila".
            if status not in (None, "READY", "DONE", "FAILED"):
                status, progresso = "FAILED", None
            erro = ultima["erro"] if status == "FAILED" else None
        return {
            "id": job_id, "export_status": status, "export_progress": progresso,
            "arquivo_exportado": job["arquivo_exportado"], "erro": erro,
        }

    def download_info(self, job_id: int) -> dict[str, Any] | None:
        job = self._job(job_id)
        arq = job.get("arquivo_exportado") if job else None
        if not arq or not os.path.exists(arq):
            return None
        p = Path(arq)
        return {"path": str(p), "filename": p.name,
                "media_type": _MEDIA.get(p.suffix.lower(), "application/octet-stream")}

    def _set_etapa(self, job_id: int, etapa: str) -> None:
        with self._store.tx() as con:
            con.execute(f"UPDATE {TABLE} SET pipeline_stage=? WHERE id=?", (etapa, job_id))

    def _set_export(self, job_id: int, status: str, progress: float | None) -> None:
        with self._store.tx() as con:
            con.execute(
                f"UPDATE {TABLE} SET export_status=?, export_progress=?, "
                "updated_at=datetime('now') WHERE id=?", (status, progress, job_id),
            )

    def delete(self, job_id: int) -> dict[str, Any]:
        falhas = 0
        with self._data.use() as con:
            # Lido com a trava: uma exportação pode ter acabado de gravar o caminho.
            job = self._job(job_id)
            table = (job or {}).get("result_table_name") or f"conciliacao_result_{job_id}"
            for t in (table, f"conciliacao_{job_id}_a", f"conciliacao_{job_id}_b"):
                con.execute(f'DROP TABLE IF EXISTS "{t}"')
            with self._store.tx() as tx:
                tx.execute(f"DELETE FROM {TABLE} WHERE id = ?", (job_id,))
            if job:
                falhas = self._apagar_exportados(job_id, job.get("arquivo_exportado"))
        self._avisos.apagar("conciliacao", job_id)
        if job and job.get("fotografia"):
            foto = json.loads(job["fotografia"])
            for lado in fotografia.LADOS:
                for parte in fotografia.partes(foto[lado]):
                    versoes.limpar(self._store, self._data, parte["id"])
        return {"success": True, "failedFiles": falhas}

    def _apagar_exportados(self, job_id: int, gravado: str | None) -> int:
        """A pasta da conciliação e o ZIP de versão anterior. Devolve quantos arquivos ficaram."""
        pasta = _export_dir() / str(job_id)
        falhas = apagar_pasta(pasta)[1]
        try:
            if gravado and not Path(gravado).resolve().is_relative_to(pasta.resolve()):
                falhas += apagar_exportado(self._store, Path(gravado), _export_dir())
        except OSError as e:
            _log.warning("Não foi possível apagar %s: %s", gravado, e)
            falhas += 1
        return falhas

    # ------------------------------------------------------------------ helpers
    def _job(self, job_id: int) -> dict[str, Any] | None:
        row = self._store.query_one(f"SELECT * FROM {TABLE} WHERE id = ?", (job_id,))
        return dict(row) if row else None

    def _sheet_meta(
        self, base: dict[str, Any], coluna_valor: str | None, conciliou: bool
    ) -> BaseSheetMeta:
        """Colunas da fotografia. O formato monetário é o atual, para o usuário poder corrigir."""
        atuais: dict[str, bool] = {}
        for parte in fotografia.partes(base):
            for c in self._fotos.colunas(parte["id"]):
                atuais[c["nome"]] = atuais.get(c["nome"], False) or c["monetaria"]
        colunas = [
            SheetColumn(sqlite_name=c["nome"], header=c["titulo"],
                        is_monetary=bool(c.get("derivada")) or atuais.get(c["nome"], c["monetaria"]))
            for c in base["colunas"]
        ]
        if not conciliou:
            return BaseSheetMeta(table=base["tabela"], columns=colunas, coluna_valor=coluna_valor)
        inverter = next((c["nome"] for c in base["colunas"]
                         if c.get("derivada") == colunas_valor.INVERTER), None)
        if inverter is None:  # conciliação anterior às colunas do app: o contador usa sempre as duas
            inverter = _INVERTER_DO_EXPORT
            colunas.append(SheetColumn(inverter, colunas_valor.titulo(
                colunas_valor.INVERTER, (c.header for c in colunas)), True))
        return BaseSheetMeta(table=base["tabela"], columns=colunas, coluna_valor=coluna_valor,
                             coluna_inverter=inverter)

    def _metrics(self, job: dict[str, Any]) -> dict[str, Any]:
        table = job.get("result_table_name") or f"conciliacao_result_{job['id']}"
        with self._data.ler() as con:
            if job["status"] in EM_ANDAMENTO or not _table_exists(con, table):
                return {"totalRows": 0, "byStatus": [], "byGroup": [], "notas": None}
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
            contagem = notas.contar(con, table)
        return {"totalRows": total, "byStatus": by_status, "byGroup": by_group, "notas": contagem}


def _etapas_pedidas(pedidas: Any, job: dict[str, Any]) -> str:
    """JSON das etapas; sem pedido, conciliação e as regras escolhidas."""
    if pedidas is None:
        return json.dumps(fotografia.etapas({**job, "etapas": None}))
    if not pedidas:
        raise ValueError("Escolha ao menos uma etapa.")
    for etapa in pedidas:
        if etapa not in fotografia.ETAPAS:
            raise ValueError(f"Etapa desconhecida: {etapa}.")
    return json.dumps([e for e in fotografia.ETAPAS if e in pedidas])


def _publico(job: dict[str, Any]) -> dict[str, Any]:
    """O job como a API devolve: as etapas em lista e sem o que é interno."""
    internos = {"fotografia", "bases_a", "bases_b", "identificador"}
    return {**{k: v for k, v in job.items() if k not in internos},
            "etapas": _etapas_gravadas(job), "resumo": _resumo_gravado(job)}


def _etapas_gravadas(job: dict[str, Any]) -> list[str]:
    try:
        return fotografia.etapas(job)
    except (ValueError, TypeError):  # não é JSON, ou não é uma lista
        _log.warning("Conciliação %s com as etapas ilegíveis", job.get("id"))
        return []


def _resumo_gravado(job: dict[str, Any]) -> dict[str, Any] | None:
    try:
        return json.loads(job["resumo"]) if job.get("resumo") else None
    except ValueError:
        _log.warning("Conciliação %s com o resumo ilegível", job.get("id"))
        return None


def _nomes_trocados(job: dict[str, Any]) -> list[dict[str, str]]:
    """O `nomes` da fotografia. Vazio antes de rodar e nas de antes de ele existir."""
    try:
        return json.loads(job["fotografia"]).get("nomes") or [] if job["fotografia"] else []
    except ValueError:
        _log.warning("Conciliação %s com a fotografia ilegível", job.get("id"))
        return []


def _bases_da_foto(foto: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    return {x: [{"id": p["id"], "nome": p["nome"], "periodo": p["periodo"]} for p in
                fotografia.partes(foto.get(f"base_{x}"))
                # Id que não é número é fotografia estragada, e derrubaria a consulta de todas.
                if p["nome"] and isinstance(p["id"], int)] for x in "ab"}


def _completar_periodo(
    bases: dict[str, list[dict[str, Any]]], hoje: dict[int, dict[str, Any]]
) -> None:
    """Fotografia sem período (as de antes de "partes"): vale o de hoje, se a base existe.

    `periodoChave` é para a tela juntar e comparar períodos escritos de jeitos diferentes.
    """
    for base in (*bases["a"], *bases["b"]):
        if base["periodo"] is None and base["id"] in hoje:
            base["periodo"] = hoje[base["id"]]["periodo"]
        base["periodoChave"] = normalizar_periodo(base["periodo"])


def _chaves_do_resultado(con: Any, table: str) -> list[str]:
    """As colunas de chave de um resultado: as que ficam entre `difference` e `a_values`."""
    cols = [d[0] for d in con.execute(f'SELECT * FROM "{table}" LIMIT 0').description]
    return cols[cols.index("difference") + 1:cols.index("a_values")]


def _planilhas(
    foto: dict[str, Any], key_ids: list[str], pedidas: list[str] | None
) -> list[str]:
    """As pedidas que existem neste job: só das bases usadas, e Comparativo só se conciliou."""
    existem = [SHEET_A] * bool(foto["base_a"]) + [SHEET_B] * bool(foto["base_b"])
    if key_ids:
        existem.append(SHEET_COMBINED)
    return [p for p in normalize_sheets(pedidas) if p in existem] or existem


def _colunas_da_linha(foto: dict[str, Any] | None) -> list[dict[str, str]]:
    """Sem chaves para mostrar, o que identifica a linha: documento, estorno e indicador."""
    if foto is None or foto["chaves"]:
        return []
    return [{"id": nome, "label": next(
        (x["titulo"] for x in foto[lado]["colunas"] if x["nome"] == nome), nome)}
        for lado, nomes in fotografia.colunas_da_regra(foto).items() for nome in nomes]


def _por_periodo(con: Any, foto: dict[str, Any], linhas: list[dict[str, Any]]) -> None:
    """Põe `base_de_origem` e `periodo` nas linhas do lado que tem mais de uma base."""
    for origem, lado in (("A", foto["base_a"]), ("B", foto["base_b"])):
        do_lado = [x for x in linhas if x["origem"] == origem]
        if not do_lado or not (lado or {}).get("periodo"):
            continue
        ids = ", ".join(str(int(x["row_id"])) for x in do_lado)
        achadas = {r[0]: r[1:] for r in con.execute(
            f'SELECT rowid, "{lado["origem"]}", "{lado["periodo"]}" FROM "{lado["tabela"]}" '
            f"WHERE rowid IN ({ids})").fetchall()}
        for x in do_lado:
            x["base_de_origem"], x["periodo"] = achadas.get(x["row_id"], (None, None))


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

    Remove diacríticos, mantém só [a-zA-Z0-9-_. espaço], troca espaços por '_' e corta em 80
    caracteres. Vazio → `conciliacao_{job_id}`.
    """
    raw = str(nome).strip() if nome and str(nome).strip() else f"conciliacao_{job_id}"
    no_accents = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode("ascii")
    sanitized = re.sub(r"[^a-zA-Z0-9\-_. ]+", "", no_accents)
    sanitized = re.sub(r"\s+", "_", sanitized).strip("_")[:80].rstrip("_")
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
