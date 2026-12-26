"""AtribuicaoService — run de atribuição: create → start → run (engine) → results → export.

Fluxo em DOIS passos (fiel à v1): POST /runs cria o run (status CREATED, não roda); POST
/runs/:id/start o torna PENDING (o JobWorker então claima). O worker chama `atribuir`
(engine da Fase 3). As chaves vêm de keysPairs (resolvidas por KeysService).
"""

from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import replace
from math import ceil
from pathlib import Path
from typing import Any

import duckdb

from ..domain.avisos import Aviso
from ..domain.chaves import normalizar_parte, rotulo_chave
from ..engine.atribuicao import AtribKey, AtribuicaoConfig, aplicar_no_destino, atribuir
from ..engine.data_store import DuckDBStore
from ..engine.db import colunas_da_tabela
from ..engine.export import export_resultado_xlsx
from ..engine.sql_chaves import parte_sql
from ..engine.sql_valores import usa_ponto_milhar
from ..metadata.store import MetadataStore
from . import colunas_valor, foto_da_atribuicao, sem_titulo_na_atribuicao, versoes
from .avisos import AvisosService
from .bases import numeros_das_celulas
from .busca import como_na_tela_sql, contem, pode_ser_data, pode_ser_dinheiro
from .jobs import EM_ANDAMENTO, latest_job, mark, sendo_lida
from .keys import KeysService, exigir_par
from .maintenance import apagar_exportado
from .titulos import sem_titulo, titulo_unico

RUNS = "atribuicao_runs"
_log = logging.getLogger(__name__)
_VALID_TIPOS = {"CONTABIL", "FISCAL"}
_MEDIA_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_SUMIU = {"error": "Esta atribuição não existe mais."}
# As três primeiras colunas da tabela de resultado, que a tela mostra por último.
_DA_LINHA = ("Linha na base", "Linha na origem", "Casou por")

# "Binder Error: ...", "Out of Memory Error: ...", "TransactionContext Error: ..."
_ERRO_DO_DUCKDB = re.compile(r"[A-Z][A-Za-z ]{1,40} Error: ")


class Recusada(ValueError):
    """As bases ou as chaves não são mais as que a tela mostrou. `dados` diz o que mudou."""

    def __init__(self, mensagem: str, **dados: Any) -> None:
        super().__init__(mensagem)
        self.dados = dados


def _id_da_chave(i: int, chave: dict[str, Any]) -> str:
    return chave["key_identifier"] or f"CHAVE_{i + 1}"


def _export_dir() -> Path:
    d = Path(os.environ.get("EXPORT_DIR") or (Path(os.environ.get("DATA_DIR", ".")) / "exports"))
    d.mkdir(parents=True, exist_ok=True)
    return d


class AtribuicaoService:
    def __init__(self, store: MetadataStore, data: DuckDBStore, keys: KeysService) -> None:
        self._store = store
        self._data = data
        self._keys = keys
        self._avisos = AvisosService(store)

    # ------------------------------------------------------------------ create
    def create_run(self, body: dict[str, Any]) -> dict[str, Any]:
        """Com um `identificador` já usado, devolve a que ele criou. Recusada se a tela está atrasada."""
        # Conferir e criar na mesma transação: outra janela pode mudar a chave, ou repetir o pedido, no meio.
        with self._store.tx():
            return self._criar(body)

    def _criar(self, body: dict[str, Any]) -> dict[str, Any]:
        origem_id = body.get("baseOrigemId")
        destino_id = body.get("baseDestinoId")
        mode = body.get("modeWrite", "OVERWRITE")
        selected = body.get("selectedColumns") or []
        keys_pairs = body.get("keysPairs") or []
        identificador = body.get("identificador") or None

        # A resposta da primeira vez pode ter se perdido.
        if identificador and (ja := self._store.query_one(
                f"SELECT id FROM {RUNS} WHERE identificador = ?", (identificador,))):
            return self.get_run(int(ja["id"]))  # type: ignore[return-value]
        if not origem_id or not destino_id:
            raise ValueError("baseOrigemId e baseDestinoId são obrigatórios")
        if origem_id == destino_id:
            raise ValueError("origem e destino devem ser diferentes")
        to = self._base_tipo(origem_id)
        td = self._base_tipo(destino_id)
        if to not in _VALID_TIPOS or td not in _VALID_TIPOS or to == td:
            raise ValueError("tipos de origem e destino devem ser FISCAL e CONTABIL distintos")
        if not keys_pairs:
            raise ValueError("keysPairs é obrigatório (>=1)")
        if mode not in ("OVERWRITE", "ONLY_EMPTY"):
            raise ValueError("modeWrite inválido")

        with self._store.tx() as con:
            self._conferir_o_que_a_tela_mostrou(keys_pairs, {to: origem_id, td: destino_id})
            self._exigir_colunas(origem_id, selected)
            self._recusar_sem_titulo(body, int(origem_id), int(destino_id), selected)
            cur = con.execute(
                f"INSERT INTO {RUNS} (nome, base_origem_id, base_destino_id, mode_write, "
                "selected_columns_json, update_original_base, status, pipeline_stage, "
                "pipeline_progress, identificador) VALUES (?,?,?,?,?,?, 'CREATED', 'created', 0, ?)",
                (body.get("nome"), origem_id, destino_id, mode, json.dumps(selected),
                 1 if body.get("updateOriginalBase", True) else 0, identificador),
            )
            run_id = int(cur.lastrowid or 0)
            self._fotografar(run_id)
            for i, kp in enumerate(keys_pairs):
                exigir_par(con, kp.get("keysPairId"))
                con.execute(
                    "INSERT INTO atribuicao_run_keys (atribuicao_run_id, keys_pair_id, "
                    "key_identifier, ordem, colunas) VALUES (?,?,?,?,?)",
                    (run_id, kp.get("keysPairId"),
                     kp.get("keyIdentifier") or f"CHAVE_{i + 1}", kp.get("ordem", i),
                     json.dumps(kp["colunas"]) if kp.get("colunas") else None),
                )
        return self.get_run(run_id)  # type: ignore[return-value]

    def _conferir_o_que_a_tela_mostrou(
        self, keys_pairs: list[dict[str, Any]], bases: dict[str, Any]
    ) -> None:
        """Recusada se uma chave não usa mais as `colunas` que vieram com ela, se uma base não as tem ou
        se está sendo lida de novo: a tela só deixa escolher a que não está."""
        mostradas = [kp for kp in keys_pairs if kp.get("colunas")]
        mudaram = []
        for kp in mostradas:
            par = self._keys.get_pair(kp["keysPairId"])
            agora = self._keys.pair_columns(kp["keysPairId"]) if par else None
            if agora != kp["colunas"]:
                mudaram.append({"id": kp["keysPairId"], "nome": par and par["nome"], "colunas": agora})
        if mudaram:
            raise Recusada(_o_que_mudou(mudaram), codigo="CHAVES_MUDARAM", chaves=mudaram)
        for tipo, base_id in bases.items():
            if mostradas and sendo_lida(self._store, base_id):
                base = self._store.query_one("SELECT nome FROM bases WHERE id = ?", (base_id,))
                nome = (base and base["nome"]) or f"Base {base_id}"
                raise Recusada(f'A base "{nome}" está sendo lida de novo. Espere terminar, confira e copie '
                               "de novo.", codigo="BASE_SENDO_LIDA", base=base_id)
            self._exigir_colunas(base_id, [c for kp in mostradas for c in _cols_for(kp["colunas"], tipo)])
            for kp in mostradas if self._tabela_lida(base_id) else ():
                _recusar(sem_titulo_na_atribuicao.recusa_da_chave(
                    self._store, int(base_id), int(kp["keysPairId"]), _cols_for(kp["colunas"], tipo)))

    def _recusar_sem_titulo(
        self, body: dict[str, Any], origem_id: int, destino_id: int, selected: list[str]
    ) -> None:
        """Recusada se uma copiada sem título pode não ser a que a tela mostrou, ou ir para outra."""
        leituras = body.get("leiturasDaOrigem")
        if leituras is not None:
            _recusar(sem_titulo_na_atribuicao.recusa_da_tela(
                self._store, origem_id, leituras, selected))
        if self._tabela_lida(origem_id) and (tabela := self._tabela_lida(destino_id)):
            try:
                with self._data.ler() as con:
                    no_destino = colunas_da_tabela(con, tabela)
            except duckdb.CatalogException:  # a base está sendo excluída
                return
            _recusar(sem_titulo_na_atribuicao.recusa_das_copiadas(
                self._store, origem_id, destino_id, selected, no_destino))

    def _tabela_lida(self, base_id: Any) -> str | None:
        base = self._store.query_one("SELECT tabela_sqlite FROM bases WHERE id = ?", (base_id,))
        return (base and base["tabela_sqlite"]) or None

    def _exigir_colunas(self, base_id: Any, precisa: list[str]) -> None:
        """Recusada se a base, já lida, não tem uma delas."""
        base = self._store.query_one("SELECT nome, tabela_sqlite FROM bases WHERE id = ?", (base_id,))
        if base is None or not base["tabela_sqlite"]:
            return  # a rodada diz
        try:
            with self._data.ler() as con:  # as mesmas que a tela mostra e que a rodada usa
                tem = colunas_da_tabela(con, base["tabela_sqlite"])
        except duckdb.CatalogException:  # a base está sendo excluída
            return
        if faltam := [c for c in dict.fromkeys(precisa) if c not in tem]:
            raise Recusada(
                _nao_tem_mais(base["nome"] or f"Base {base_id}",
                              [sem_titulo(titulo_unico(self._store, c)) for c in faltam]),
                codigo="COLUNAS_SUMIRAM", base=base_id, colunas=faltam)

    # ------------------------------------------------------------------ start
    def start_run(self, run_id: int) -> tuple[int, dict[str, Any]]:
        # Conferir e mudar na mesma transação: a que já saiu da fila não pode voltar para ela.
        with self._store.tx() as con:
            run = self._run(run_id)
            if run is None:
                return 404, _SUMIU
            if run["status"] in ("RUNNING", "DONE"):
                return 409, {"error": "Esta atribuição já está rodando ou já terminou."}
            con.execute(
                f"UPDATE {RUNS} SET status='PENDING', erro=NULL, updated_at=datetime('now') "
                "WHERE id=?", (run_id,),
            )
        return 200, {"runId": run_id, "status": "started"}

    # ------------------------------------------------------------------ process
    def process(self, run: Any) -> None:
        try:
            self._rodar(run)
        except duckdb.Error as e:  # em inglês, e a mensagem pode trazer dado do cliente
            _log.warning("Atribuição %s: %s", run["id"], type(e).__name__)
            raise ValueError("O app não conseguiu copiar as colunas. Veja se há espaço no disco e "
                             "tente de novo.") from None

    def _rodar(self, run: Any) -> None:
        run_id = int(run["id"])
        origem_id, destino_id = run["base_origem_id"], run["base_destino_id"]
        selected = json.loads(run["selected_columns_json"] or "[]")
        result_table = f"atribuicao_result_{run_id}"
        # Tudo com a trava: enquanto se espera por ela, a base pode passar a ter outra tabela.
        with self._data.use() as con:
            nomes = self._nomes_das_bases(run)
            origem_table, destino_table = self._base_table(origem_id), self._base_table(destino_id)
            for nome, tabela in zip(nomes, (origem_table, destino_table)):
                if not _table_exists(con, tabela):
                    raise ValueError(f'Os dados da base "{nome}" não estão mais no app. Leia a base de '
                                     "novo, em Bases, e tente outra vez.")
            self._conferir_copiadas(con, run, nomes[0], origem_table, selected)
            foto = foto_da_atribuicao.tirar(self._store, run)
            keys = self._chaves(run_id, origem_id, destino_id)
            self._conferir_chaves(con, run_id, keys, nomes, (origem_table, destino_table))
            self._conferir_sem_titulo(con, run, keys, selected, destino_table)
            self._set_etapa(run_id, "casando")
            config = AtribuicaoConfig(keys=keys, selected_columns=selected, mode=run["mode_write"])
            feito = atribuir(con, config, table_origem=origem_table,
                             table_destino=destino_table, result=result_table)
            total_destino = None
            tinha = colunas_da_tabela(con, destino_table)
            foto["criadas"] = [c for c in selected
                               if run["update_original_base"] and c not in tinha]
            try:
                total_destino = _contar_linhas(con, destino_table)
                foto["origem"]["linhas"] = _contar_linhas(con, origem_table)
            except Exception as e:  # a contagem é acessória; a mensagem pode trazer dado do cliente
                _log.warning("Atribuição %s: linhas das bases não gravadas (%s)",
                             run_id, type(e).__name__)
            if run["update_original_base"]:
                self._set_etapa(run_id, "gravando")
                self._gravar_na_base(con, int(destino_id), selected, result_table)
        self._avisos.registrar("atribuicao", run_id, _com_titulos(feito.avisos, foto["titulos"]))
        with self._store.tx() as con:
            con.execute(
                f"UPDATE {RUNS} SET pipeline_stage='done', pipeline_progress=100, "
                "result_table_name=?, linhas=?, total_destino=?, fotografia=?, "
                "updated_at=datetime('now') WHERE id=?",
                (result_table, feito.linhas, total_destino, json.dumps(foto, ensure_ascii=False),
                 run_id),
            )

    def _chaves(self, run_id: int, origem_id: object, destino_id: object) -> list[AtribKey]:
        origem_tipo, destino_tipo = self._base_tipo(origem_id), self._base_tipo(destino_id)
        monetarias = self._monetarias(origem_id), self._monetarias(destino_id)
        keys: list[AtribKey] = []
        for i, rk in enumerate(self._run_keys(run_id)):
            # As que a tela mostrou: uma mudança em Regras vale a partir da próxima.
            cols = (json.loads(rk["colunas"]) if rk["colunas"]
                    else self._keys.pair_columns(int(rk["keys_pair_id"])))
            cols_o, cols_d = _cols_for(cols, origem_tipo), _cols_for(cols, destino_tipo)
            keys.append(AtribKey(
                key_id=_id_da_chave(i, rk),
                origem_cols=cols_o, destino_cols=cols_d,
                valores=[o in monetarias[0] or d in monetarias[1]
                         for o, d in zip(cols_o, cols_d)],
            ))
        if not keys:
            raise ValueError("Esta atribuição não tem nenhuma chave.")
        return keys

    def _nomes_das_bases(self, run: Any) -> list[str]:
        """Origem e destino. ValueError se uma delas foi excluída."""
        foto = json.loads(run["fotografia"]) if run["fotografia"] else {}
        nomes = []
        for lado in foto_da_atribuicao.LADOS:
            base_id = run[f"base_{lado}_id"]
            row = self._store.query_one("SELECT nome FROM bases WHERE id = ?", (base_id,))
            nome = (row or foto.get(lado) or {"nome": None})["nome"] or f"Base {base_id}"
            if row is None:
                raise ValueError(f'A base "{nome}" foi excluída.')
            nomes.append(nome)
        return nomes

    def _conferir_copiadas(
        self, con: Any, run: Any, base: str, tabela: str, selected: list[str]
    ) -> None:
        existem = colunas_da_tabela(con, tabela)
        faltam = [c for c in selected if c not in existem]
        if not faltam:
            return
        [descrita] = foto_da_atribuicao.descrever(self._store, [dict(run)])
        raise ValueError(_nao_tem_mais(
            base, [c["titulo"] for c in descrita["colunas"] if c["nome"] in faltam]))

    def _conferir_chaves(
        self, con: Any, run_id: int, keys: list[AtribKey], nomes: list[str],
        tabelas: tuple[str, str],
    ) -> None:
        """A chave vale para bases que ainda não a conhecem: a coluna pode não existir nesta."""
        existem = [colunas_da_tabela(con, t) for t in tabelas]
        for rk, k in zip(self._run_keys(run_id), keys):
            for base, colunas, do_lado in zip(nomes, existem, (k.origem_cols, k.destino_cols)):
                if falta := next((c for c in do_lado if c not in colunas), None):
                    par = self._keys.get_pair(int(rk["keys_pair_id"])) or {}
                    titulo = sem_titulo(titulo_unico(self._store, falta))
                    raise ValueError(f'A base "{base}" não tem a coluna {titulo}, que a chave '
                                     f'"{par.get("nome")}" usa. Corrija a chave, em Regras'
                                     f"{', e faça outra cópia' if rk['colunas'] else ''}.")

    def _conferir_sem_titulo(
        self, con: Any, run: Any, keys: list[AtribKey], selected: list[str], destino_table: str
    ) -> None:
        """De novo: desde a criação, uma base pode ter sido lida outra vez."""
        origem_id, destino_id = int(run["base_origem_id"]), int(run["base_destino_id"])
        recusas = [sem_titulo_na_atribuicao.recusa_da_releitura(self._store, run, selected),
                   sem_titulo_na_atribuicao.recusa_das_copiadas(
                       self._store, origem_id, destino_id, selected,
                       colunas_da_tabela(con, destino_table))]
        for rk, k in zip(self._run_keys(int(run["id"])), keys):
            recusas += [sem_titulo_na_atribuicao.recusa_da_chave(
                self._store, base_id, int(rk["keys_pair_id"]), colunas)
                for base_id, colunas in ((origem_id, k.origem_cols), (destino_id, k.destino_cols))]
        if frase := next(filter(None, recusas), None):
            raise ValueError(frase)

    # ------------------------------------------------------------------ read
    def list_runs(self, *, page: int = 1, page_size: int = 20, status: str | None = None) -> dict:
        where, params = ("", ())
        if status:
            where, params = (" WHERE status = ?", (status,))
        total = self._store.query_one(f"SELECT count(*) c FROM {RUNS}{where}", params)["c"]  # type: ignore[index]
        offset = (page - 1) * page_size
        rows = self._store.query_all(
            f"SELECT * FROM {RUNS}{where} ORDER BY id DESC LIMIT ? OFFSET ?",
            params + (page_size, offset),
        )
        avisos = self._avisos.resumir("atribuicao", [r["id"] for r in rows])
        por_situacao = {r["status"]: r["n"] for r in self._store.query_all(
            f"SELECT status, count(*) n FROM {RUNS} GROUP BY status ORDER BY status")}
        return {
            "page": page, "pageSize": page_size, "total": total,
            "totalPages": ceil(total / page_size) if page_size else 0,
            "porSituacao": por_situacao,  # de todas, e não só das que o filtro deixa
            "data": [{**r, "avisos": avisos[r["id"]]["quantidade"]}
                     for r in self._enrich([dict(r) for r in rows])],
        }

    def get_run(self, run_id: int) -> dict[str, Any] | None:
        run = self._run(run_id)
        if run is None:
            return None
        keys = self._chaves_com_nome(run)
        [d] = self._enrich([run])
        d["keys"] = keys
        ultima = latest_job(self._store, "atribuicao_export_jobs", "atribuicao_run_id", run_id)
        d["export_erro"] = ultima["erro"] if ultima and d["export_status"] == "FAILED" else None
        return d

    def results(
        self, run_id: int, *, page: int = 1, page_size: int = 50, search: str | None = None
    ) -> dict[str, Any] | None:
        """Uma página do resultado, com o número de cada célula copiada que tem um.

        A busca olha o que a tela mostra: as linhas contam da 1, e a chave tem o nome que a pessoa deu.
        """
        run = self._run(run_id)
        if run is None:
            return None
        table = run.get("result_table_name") or f"atribuicao_result_{run_id}"
        with self._data.ler() as con:
            # Run em andamento não mostra resultado, mesmo que a tabela já exista.
            if run["status"] in EM_ANDAMENTO or not _table_exists(con, table):
                return {"page": page, "pageSize": page_size, "total": 0, "totalPages": 0,
                        "data": [], "columns": [], "colunas": [], "monetarias": [], "numeros": {}}
            cols = [d[0] for d in con.execute(f'SELECT * FROM "{table}" LIMIT 0').description]
            chaves = self._chaves_com_nome(run)
            monetarias = foto_da_atribuicao.monetarias(self._store, run)
            colunas = self._colunas_do_resultado(run, cols)
            copiadas = [c["nome"] for c in colunas if c["tipo"] == "copiada"]
            where, params = _filtro(con, table, (search or "").strip(), colunas, monetarias, chaves)
            total = con.execute(f'SELECT count(*) FROM "{table}"{where}', params).fetchone()[0]
            offset = (page - 1) * page_size
            recs = con.execute(
                f'SELECT * FROM "{table}"{where} LIMIT ? OFFSET ?', params + [page_size, offset]
            ).fetchall()
            data = [dict(zip(cols, r)) for r in recs]
            numeros = numeros_das_celulas(con, table, copiadas, data)
        return {
            "page": page, "pageSize": page_size, "total": total,
            "totalPages": ceil(total / page_size) if page_size else 0,
            "data": data, "columns": cols, "colunas": colunas, "monetarias": monetarias,
            "numeros": numeros,
        }

    def _colunas_do_resultado(self, run: dict[str, Any], nomes: list[str]) -> list[dict[str, str]]:
        """As copiadas, com o título na planilha de origem; as chaves; por fim, o que diz de que linha é.

        Pelo lugar na tabela, e não pelo nome: a planilha pode ter uma coluna "matched_key".
        """
        [descrita] = self._enrich([run])
        fim = len(_DA_LINHA) + len(descrita["colunas"])
        linha, copiadas, chaves = nomes[:len(_DA_LINHA)], nomes[len(_DA_LINHA):fim], nomes[fim:]
        # Com uma coluna copiada chamada "chave_1", a da chave ganha outro nome na tabela.
        rotulos = [_id_da_chave(i, rk) for i, rk in enumerate(self._run_keys(run["id"]))]
        if len(rotulos) != len(chaves):
            rotulos = chaves
        return [
            *({"nome": n, "titulo": c["titulo"], "tipo": "copiada"}
              for n, c in zip(copiadas, descrita["colunas"])),
            *({"nome": n, "titulo": rotulo_chave(r), "tipo": "chave"}
              for n, r in zip(chaves, rotulos)),
            *({"nome": n, "titulo": t, "tipo": "linha"} for n, t in zip(linha, _DA_LINHA)),
        ]

    # ------------------------------------------------------------------ export
    def export(self, run_id: int) -> tuple[int, dict[str, Any]]:
        """O arquivo pronto ou, se não há, o pedido dele. Perguntar de novo não gera outro."""
        with self._store.tx() as con:
            run = self._run(run_id)
            if run is None:
                return 404, _SUMIU
            if run["status"] != "DONE":
                return 409, {"error": "Esta atribuição ainda não terminou."}
            arq = run.get("arquivo_exportado")
            if arq and Path(arq).exists():
                return 200, {"status": "ready",
                             "downloadUrl": f"/atribuicoes/runs/{run_id}/download-xlsx"}
            ultima = latest_job(self._store, "atribuicao_export_jobs", "atribuicao_run_id", run_id)
            if ultima is None or ultima["status"] not in EM_ANDAMENTO:
                con.execute("INSERT INTO atribuicao_export_jobs (atribuicao_run_id, status) "
                            "VALUES (?, 'PENDING')", (run_id,))
                con.execute(
                    f"UPDATE {RUNS} SET export_status='PENDING', export_progress=0, "
                    "updated_at=datetime('now') WHERE id=?", (run_id,),
                )
        return 200, {"status": "processing", "message": "Exportação iniciada"}

    def process_export(self, export_row: Any) -> None:
        run_id = int(export_row["atribuicao_run_id"])
        out_path = _export_dir() / f"atribuicao_{run_id}.xlsx"
        # A trava vai até o caminho gravado: a exclusão vê o arquivo ou a exportação vê que sumiu.
        with self._data.use() as con:
            run = self._run(run_id)
            if run is None:
                raise ValueError(_SUMIU["error"])
            table = run.get("result_table_name") or f"atribuicao_result_{run_id}"
            self._set_export(run_id, "RUNNING", 0)
            try:
                if not _table_exists(con, table):
                    raise ValueError("O resultado desta atribuição não existe mais.")
                export_resultado_xlsx(con, table, str(out_path), monetary_cols=())
            except Exception as e:
                _log.warning("Atribuição %s: XLSX não gerado (%s)", run_id, type(e).__name__)
                motivo = str(e) if isinstance(e, ValueError) else (
                    "Não foi possível gravar o arquivo. Veja se há espaço no disco e se ele não "
                    "está aberto em outro programa.")
                try:
                    out_path.unlink(missing_ok=True)  # ficou pela metade
                except OSError:
                    pass
                # Juntos: quem pedir outra entre uma gravação e a outra teria o pedido apagado.
                with self._store.tx():
                    mark(self._store, "atribuicao_export_jobs", int(export_row["id"]), "FAILED", motivo)
                    self._set_export(run_id, "FAILED", None)
                raise ValueError(motivo) from None
            with self._store.tx() as tx:
                tx.execute(
                    f"UPDATE {RUNS} SET arquivo_exportado=?, export_status='READY', "
                    "export_progress=100, updated_at=datetime('now') WHERE id=?",
                    (str(out_path), run_id),
                )

    def download_info(self, run_id: int) -> dict[str, Any] | None:
        run = self._run(run_id)
        arq = run.get("arquivo_exportado") if run else None
        if not arq or not Path(arq).exists():
            return None
        p = Path(arq)
        return {"path": str(p), "filename": p.name, "media_type": _MEDIA_XLSX}

    # ------------------------------------------------------------------ delete
    def delete(self, run_id: int) -> tuple[int, dict[str, Any]]:
        """Apaga o resultado e o XLSX. O que já foi gravado na base de destino fica nela."""
        if recusa := self._nao_pode_excluir(self._run(run_id)):
            return recusa  # sem esperar a trava, que pode estar com ela mesma
        with self._data.use() as con, self._store.tx() as tx:
            # De novo: ela pode ter sido iniciada, ou exportada, enquanto se esperava.
            run = self._run(run_id)
            if recusa := self._nao_pode_excluir(run):
                return recusa
            assert run is not None
            table = run.get("result_table_name") or f"atribuicao_result_{run_id}"
            con.execute(f'DROP TABLE IF EXISTS "{table}"')
            for tabela in ("atribuicao_run_keys", "atribuicao_export_jobs"):
                tx.execute(f"DELETE FROM {tabela} WHERE atribuicao_run_id = ?", (run_id,))
            tx.execute(f"DELETE FROM {RUNS} WHERE id = ?", (run_id,))
        arq = run.get("arquivo_exportado")
        falhas = apagar_exportado(self._store, Path(arq), _export_dir()) if arq else 0
        self._avisos.apagar("atribuicao", run_id)
        return 200, {"success": True, "failedFiles": falhas}

    @staticmethod
    def _nao_pode_excluir(run: dict[str, Any] | None) -> tuple[int, dict[str, Any]] | None:
        if run is None:
            return 404, _SUMIU
        if run["status"] in EM_ANDAMENTO:
            return 409, {"error": "Esta atribuição está na fila ou rodando. Espere ela terminar."}
        return None

    # ------------------------------------------------------------------ helpers
    def _gravar_na_base(self, con: Any, base_id: int, columns: list[str], result: str) -> None:
        """Leva o resultado para a base de destino. As colunas, e a ABS e a Inverter que dependem
        delas, aparecem todas de uma vez; as que a base não tinha entram na lista (fiel à v1)."""
        with versoes.alterar(self._store, con, base_id) as tabela:
            aplicar_no_destino(con, columns, table_destino=tabela, result=result)
            colunas_valor.recalcular(self._store, con, base_id, tabela, columns)
        with self._store.tx() as tx:
            for col in columns:
                tx.execute(
                    "INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name, "
                    "is_monetary, do_app) SELECT ?, (SELECT coalesce(max(col_index), -1) + 1 FROM "
                    "base_columns WHERE base_id = ?), ?, ?, 0, 1 WHERE NOT EXISTS "
                    "(SELECT 1 FROM base_columns WHERE base_id = ? AND sqlite_name = ?)",
                    (base_id, base_id, col, col, base_id, col),
                )
            versoes.mudou(tx, base_id, tabela)

    def _monetarias(self, base_id: object) -> set[str]:
        return {str(r["sqlite_name"]) for r in self._store.query_all(
            "SELECT sqlite_name FROM base_columns WHERE base_id = ? AND is_monetary = 1",
            (base_id,))}

    def _run(self, run_id: int) -> dict[str, Any] | None:
        row = self._store.query_one(f"SELECT * FROM {RUNS} WHERE id = ?", (run_id,))
        return dict(row) if row else None

    def _run_keys(self, run_id: int) -> list[dict[str, Any]]:
        return [dict(r) for r in self._store.query_all(
            "SELECT * FROM atribuicao_run_keys WHERE atribuicao_run_id = ? ORDER BY ordem, id",
            (run_id,))]

    def _chaves_com_nome(self, run: dict[str, Any]) -> list[dict[str, Any]]:
        nomes = foto_da_atribuicao.nomes_das_chaves(self._store, run)
        return [{**k, "nome": nomes.get(k["keys_pair_id"])} for k in self._run_keys(run["id"])]

    def _fotografar(self, run_id: int) -> None:
        run = self._run(run_id) or {}
        foto = foto_da_atribuicao.tirar(self._store, run)
        if planilha := sem_titulo_na_atribuicao.planilha_da_origem(
                self._store, run["base_origem_id"], json.loads(run["selected_columns_json"])):
            foto["planilha"] = planilha
        with self._store.tx() as con:
            con.execute(f"UPDATE {RUNS} SET fotografia=? WHERE id=?",
                        (json.dumps(foto, ensure_ascii=False), run_id))

    def _enrich(self, runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        for run in foto_da_atribuicao.descrever(self._store, runs):
            run["selected_columns"] = json.loads(run.get("selected_columns_json") or "[]")
            # Antes, o erro do banco de dados era gravado como veio.
            em_ingles = _ERRO_DO_DUCKDB.match(run["erro"] or "")
            run["erro_original"] = run["erro"] if em_ingles else None
            if em_ingles:
                run["erro"] = "O app encontrou um erro ao copiar as colunas. Inicie de novo."
            run["update_original_base"] = bool(run.get("update_original_base"))
        return runs

    def _base_tipo(self, base_id: object) -> str:
        row = self._store.query_one("SELECT tipo FROM bases WHERE id = ?", (base_id,))
        if row is None:
            raise ValueError("A base escolhida não existe mais.")
        return str(row["tipo"])

    def _base_table(self, base_id: object) -> str:
        row = self._store.query_one("SELECT tabela_sqlite FROM bases WHERE id = ?", (base_id,))
        if row is None or not row["tabela_sqlite"]:
            raise ValueError("Uma das bases ainda não foi lida.")
        return str(row["tabela_sqlite"])

    def _set_etapa(self, run_id: int, etapa: str) -> None:
        with self._store.tx() as con:
            con.execute(f"UPDATE {RUNS} SET pipeline_stage=? WHERE id=?", (etapa, run_id))

    def _set_export(self, run_id: int, status: str, progress: float | None) -> None:
        with self._store.tx() as con:
            con.execute(
                f"UPDATE {RUNS} SET export_status=?, export_progress=?, "
                "updated_at=datetime('now') WHERE id=?", (status, progress, run_id),
            )


def _cols_for(pair_cols: dict[str, list[str]], tipo: str) -> list[str]:
    return pair_cols["contabil"] if tipo == "CONTABIL" else pair_cols["fiscal"]


def _recusar(frase: str | None) -> None:
    if frase:
        raise Recusada(frase, codigo="SEM_TITULO")


def _com_titulos(avisos: list[Aviso], titulos: dict[str, str]) -> list[Aviso]:
    return [replace(a, exemplos=[
        {**e, "coluna": titulos.get(str(e["coluna"]), e["coluna"])} if "coluna" in e else e
        for e in a.exemplos]) for a in avisos]


def _nao_tem_mais(base: str, titulos: list[str]) -> str:
    return (f'A base "{base}" não tem mais '
            f"{'esta coluna' if len(titulos) == 1 else 'estas colunas'}: {', '.join(titulos)}.")


def _o_que_mudou(chaves: list[dict[str, Any]]) -> str:
    frases = [f'A chave "{c["nome"]}" mudou em Regras.' if c["colunas"] is not None
              else "Uma das chaves foi excluída em Regras." for c in chaves]
    return " ".join([*dict.fromkeys(frases), "Confira e copie de novo."])


def _filtro(
    con: Any, table: str, termo: str, colunas: list[dict[str, str]], monetarias: list[str],
    chaves: list[dict[str, Any]],
) -> tuple[str, list[object]]:
    if not termo:
        return "", []
    refs: dict[str, list[str]] = {"copiada": [], "chave": [], "linha": []}
    for c in colunas:
        refs[c["tipo"]].append('"' + c["nome"].replace('"', '""') + '"')
    # A tela escreve o negativo com o sinal de menos, e a planilha pode ter um num texto.
    digitado, termo = termo, termo.replace("\u2212", "-")
    formas = dict.fromkeys((digitado, termo))
    data, numero = pode_ser_data(termo), pode_ser_dinheiro(termo)
    valor = normalizar_parte(termo, valor=True)
    # Saber como a coluna escreve os milhares é ler ela inteira: só se for preciso.
    dinheiro = {'"' + c.replace('"', '""') + '"': bool(numero or valor) and usa_ponto_milhar(con, table, c)
                for c in monetarias}
    na_tela = [como_na_tela_sql(ref, valor=numero and ref in dinheiro, ponto_milhar=dinheiro.get(ref, False))
               for ref in refs["copiada"] if data or (numero and ref in dinheiro)]
    partes = [contem(na_tela, termo, normalizado=False),
              *(contem(refs["copiada"], f, normalizado=False) for f in formas),
              *(contem(refs["chave"], f) for f in formas)]
    na_base, na_origem, casou_por = refs["linha"]
    if re.fullmatch(r"[0-9]+|[0-9]{1,3}(\.[0-9]{3})+", termo):
        linha_da_tela = termo.replace(".", "")
        partes.append((" OR ".join(f"{linha} + 1 = TRY_CAST(? AS BIGINT)"
                                   for linha in (na_base, na_origem)), [linha_da_tela] * 2))
    achadas = [_id_da_chave(i, k) for i, k in enumerate(chaves)
               if any(f.casefold() in (k["nome"] or f"{i + 1}ª chave").casefold() for f in formas)]
    if achadas:
        partes.append((f"{casou_por} IN ({', '.join('?' * len(achadas))})", list(achadas)))
    if valor:
        for ref, milhar in dinheiro.items():
            partes.append((f"{parte_sql(ref, valor=True, ponto_milhar=milhar)} = ?", [valor]))
    return (" WHERE " + " OR ".join(f"({sql})" for sql, _ in partes if sql),
            [p for _, ps in partes for p in ps])


def _contar_linhas(con: Any, table: str) -> int:
    return int(con.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0])


def _table_exists(con: Any, table: str) -> bool:
    return con.execute(
        "SELECT 1 FROM information_schema.tables WHERE table_name = ?", (table,)
    ).fetchone() is not None
