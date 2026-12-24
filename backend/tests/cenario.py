"""Montador de cenários: do arquivo ao resultado, pelos mesmos serviços que o app usa."""

from __future__ import annotations

import csv
import io
import zipfile
from pathlib import Path
from typing import Any, Callable

import openpyxl

from altool.engine.data_store import DuckDBStore
from altool.metadata.store import MetadataStore
from altool.services.avisos import AvisosService
from altool.services.bases import BasesService
from altool.services.conciliacoes import ConciliacaoService
from altool.services.configs import ConfigsService
from altool.services.jobs import process_pending_once


class Cenario:
    def __init__(self, tmp_path: Path, *, em_arquivo: bool = False) -> None:
        """`em_arquivo`: os dois bancos ficam em `tmp_path/bancos`, como no app."""
        self.tmp = tmp_path
        self.bancos = tmp_path / "bancos"
        if em_arquivo:
            self.bancos.mkdir()
        self.store = MetadataStore(self.bancos / "meta.sqlite3" if em_arquivo else ":memory:")
        self.store.bootstrap()
        self.data = DuckDBStore(str(self.bancos / "dados.duckdb") if em_arquivo else None)
        self.bases = BasesService(self.store, self.data)
        self.configs = ConfigsService(self.store)
        self.concil = ConciliacaoService(self.store, self.data, self.configs)
        self._n = 0

    # ------------------------------------------------------------------ bases
    def arquivo(
        self, linhas: list[list], *, ext: str = "xlsx", texto: str | None = None,
        codificacao: str = "utf-8",
    ) -> Path:
        self._n += 1
        path = self.tmp / f"base_{self._n}.{ext}"
        if texto is not None:
            path.write_bytes(texto.encode(codificacao))
        elif ext == "xlsx":
            wb = openpyxl.Workbook()
            for linha in linhas:
                wb.active.append(linha)
                for celula in wb.active[wb.active.max_row]:
                    if celula.data_type == "f":  # "=1+1" é texto, não fórmula
                        celula.data_type = "s"
            wb.save(path)
        else:
            buf = io.StringIO()
            csv.writer(buf, delimiter=";").writerows(linhas)
            path.write_bytes(buf.getvalue().encode(codificacao))
        return path

    def base(
        self, tipo: str, linhas: list[list], *, ext: str = "xlsx", texto: str | None = None,
        codificacao: str = "utf-8", **campos: Any,
    ) -> int:
        """Cria e ingere uma base; a primeira linha é o cabeçalho."""
        path = self.arquivo(linhas, ext=ext, texto=texto, codificacao=codificacao)
        [b] = self.bases.create_bases([{
            "tipo": tipo, "nome": f"{tipo} {self._n}", "subtype": "x",
            "arquivo_caminho": str(path), **campos,
        }])
        self.ingerir(b["id"])
        return int(b["id"])

    def ingerir(self, base_id: int) -> None:
        """Lê a base; se ela já tem dados, lê de novo."""
        self.bases.enqueue_ingest(base_id, reler=True)
        self._rodar("ingest_jobs", lambda r: self.bases.process_ingest(int(r["base_id"])))

    # ------------------------------------------------------------ conciliação
    def conciliar(
        self, a: int, b: int, *, chaves: list[tuple[list[str], list[str]]],
        valor: tuple[str, str], inverter: bool = False, limite: float = 0.0,
        estorno: dict | None = None, cancelamento: dict | None = None,
        mapeamento: list[dict] | None = None, **job: Any,
    ) -> int:
        """Configura e roda uma conciliação. Devolve o id do job, já concluído."""
        cfg = self.configs.create_conciliacao(
            nome="cfg", base_contabil_id=a, base_fiscal_id=b,
            chaves_contabil={f"CHAVE_{i}": ca for i, (ca, _) in enumerate(chaves, 1)},
            chaves_fiscal={f"CHAVE_{i}": cb for i, (_, cb) in enumerate(chaves, 1)},
            coluna_conciliacao_contabil=valor[0], coluna_conciliacao_fiscal=valor[1],
            inverter_sinal_fiscal=inverter, limite_diferenca_imaterial=limite,
        )
        corpo: dict[str, Any] = {"configConciliacaoId": cfg["id"], "nome": "job", **job}
        if estorno:
            corpo["configEstornoId"] = self.configs.create_estorno(
                nome="e", base_id=a, **estorno)["id"]
        if cancelamento:
            corpo["configCancelamentoId"] = self.configs.create_cancelamento(
                nome="c", base_id=b, **cancelamento)["id"]
        if mapeamento:
            corpo["configMapeamentoId"] = self.configs.create_mapeamento(
                nome="m", base_contabil_id=a, base_fiscal_id=b, mapeamentos=mapeamento)["id"]
        return self.rodar(corpo)

    def rodar(self, corpo: dict[str, Any]) -> int:
        job_id = int(self.concil.create_job(corpo)["id"])
        self._rodar("jobs_conciliacao", self.concil.process)
        return job_id

    def linhas(self, job_id: int) -> list[dict[str, Any]]:
        """Todas as linhas do resultado, por origem e posição na planilha."""
        with self.data.use() as con:
            cur = con.execute(
                f'SELECT * FROM "conciliacao_result_{job_id}" ORDER BY origem, row_id')
            nomes = [d[0] for d in cur.description]
            return [dict(zip(nomes, r)) for r in cur.fetchall()]

    def situacao(self, job_id: int) -> dict[str, list[tuple[str, str]]]:
        """{"A": [(status, grupo), ...], "B": [...]}, na ordem da planilha."""
        out: dict[str, list[tuple[str, str]]] = {"A": [], "B": []}
        for linha in self.linhas(job_id):
            out[linha["origem"]].append((linha["status"], linha["grupo"]))
        return out

    def avisos(self, dono: int, escopo: str = "conciliacao") -> list[dict[str, Any]]:
        return AvisosService(self.store).listar(escopo, dono)

    def marcar_monetaria(self, base_id: int, *colunas: str) -> None:
        for col in self.bases.get_columns(base_id):
            if col["sqlite_name"] in colunas:
                self.bases.patch_column(base_id, col["id"], True)

    def exportar(self, job_id: int, sheets: list[str] | None = None) -> dict[str, list[list]]:
        """Gera o ZIP e devolve {arquivo: linhas}, somando as abas de cada planilha."""
        self.concil.exportar(job_id, sheets or ["base_a", "base_b", "comparativo"])
        self._rodar("export_jobs", self.concil.process_export)
        info = self.concil.download_info(job_id)
        assert info is not None
        out: dict[str, list[list]] = {}
        with zipfile.ZipFile(info["path"]) as zf:
            for nome in zf.namelist():
                wb = openpyxl.load_workbook(io.BytesIO(zf.read(nome)))
                out[nome] = [list(r) for ws in wb for r in ws.iter_rows(values_only=True)]
        return out

    # ---------------------------------------------------------------- interno
    def _rodar(self, fila: str, processo: Callable[[Any], None]) -> None:
        assert process_pending_once(self.store, fila, processo), f"nada pendente em {fila}"
        job = self.store.query_one(f"SELECT * FROM {fila} ORDER BY updated_at DESC, id DESC LIMIT 1")
        falhas = self.store.query_all(f"SELECT erro FROM {fila} WHERE status = 'FAILED'")
        assert not falhas, f"{fila}: {falhas[-1]['erro']}"
        assert job is not None
