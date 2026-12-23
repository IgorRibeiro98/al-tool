"""Compara o resultado do app com a conciliação feita por um contador, linha a linha.

    python -m altool.tools.gabarito storage/ref/contador/<caso>

A pasta do caso tem as planilhas e um `caso.toml` (bases, chaves, regras e onde está a
classificação do contador). O fluxo é o do app: os mesmos serviços importam e conciliam.

`aceitas.csv` (lado,id,motivo), opcional, lista divergências já explicadas. O comando grava
`divergencias.xlsx` na pasta e termina com código 1 se sobrar divergência sem explicação.

Dados de cliente ficam fora do Git: a pasta `storage/` é ignorada.
"""

from __future__ import annotations

import csv
import sys
import tempfile
import tomllib
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..engine.data_store import DuckDBStore
from ..engine.ingest import IngestSpec, column_mapping, ingest
from ..metadata.store import MetadataStore
from ..services.bases import BasesService
from ..services.conciliacoes import ConciliacaoService
from ..services.configs import ConfigsService
from ..services.jobs import process_pending_once

AUSENTE = "(ausente)"


@dataclass(frozen=True)
class Comparacao:
    total: int
    iguais: int
    valor_total: float
    valor_igual: float
    matriz: dict[tuple[str, str], int]  # (contador, app) → linhas
    divergencias: list[dict[str, Any]] = field(default_factory=list)


def _norm(texto: object) -> str:
    return " ".join(str(texto or "").split()).casefold()


def _indexar(linhas: list[dict[str, Any]], quem: str) -> dict[tuple[str, str], dict[str, Any]]:
    out: dict[tuple[str, str], dict[str, Any]] = {}
    for linha in linhas:
        k = (str(linha["lado"]), str(linha["id"]))
        if k in out:
            raise ValueError(f"id repetido em {quem}: {k[0]} {k[1]}")
        out[k] = linha
    return out


def comparar(contador: list[dict[str, Any]], app: list[dict[str, Any]]) -> Comparacao:
    """Compara status (e grupo, quando o contador informa um) por (lado, id).

    `grupo` do contador vale como prefixo: "Encontrado com diferença" aceita as variações
    BASE A/B MAIOR, que o contador não separa.
    """
    c, a = _indexar(contador, "contador"), _indexar(app, "app")
    matriz: Counter[tuple[str, str]] = Counter()
    divergencias: list[dict[str, Any]] = []
    iguais, valor_total, valor_igual = 0, 0.0, 0.0
    for k in sorted(c.keys() | a.keys()):
        lc, la = c.get(k), a.get(k)
        sc = str(lc["status"]) if lc else AUSENTE
        sa = str(la["status"]) if la else AUSENTE
        gc, ga = (lc or {}).get("grupo"), (la or {}).get("grupo")
        valor = float((la or lc or {}).get("valor") or 0)
        matriz[(sc, sa)] += 1
        valor_total += abs(valor)
        if _norm(sc) == _norm(sa) and (not gc or _norm(ga).startswith(_norm(gc))):
            iguais += 1
            valor_igual += abs(valor)
        else:
            divergencias.append({
                "lado": k[0], "id": k[1], "contador": sc, "app": sa,
                "grupo_contador": gc, "grupo_app": ga, "valor": valor,
                "chave": (la or {}).get("chave"),
            })
    return Comparacao(
        total=len(c.keys() | a.keys()), iguais=iguais, valor_total=round(valor_total, 2),
        valor_igual=round(valor_igual, 2), matriz=dict(matriz), divergencias=divergencias,
    )


# ------------------------------------------------------------------ caso real

def ler_aceitas(pasta: Path) -> dict[tuple[str, str], str]:
    arquivo = pasta / "aceitas.csv"
    if not arquivo.exists():
        return {}
    with arquivo.open(encoding="utf-8", newline="") as f:
        return {(r["lado"], r["id"]): r["motivo"] for r in csv.DictReader(f)}


class _Caso:
    def __init__(self, pasta: Path, trabalho: Path) -> None:
        self.pasta = pasta
        self.cfg = tomllib.loads((pasta / "caso.toml").read_text(encoding="utf-8"))
        self.store = MetadataStore(":memory:")
        self.store.bootstrap()
        self.data = DuckDBStore(str(trabalho / "caso.duckdb"))
        self.bases = BasesService(self.store, self.data)
        self.configs = ConfigsService(self.store)
        self.concil = ConciliacaoService(self.store, self.data, self.configs)

    def _rodar(self, fila: str, processo: Any) -> None:
        process_pending_once(self.store, fila, processo)
        falha = self.store.query_one(f"SELECT erro FROM {fila} WHERE status='FAILED'")
        if falha:
            raise RuntimeError(f"{fila}: {falha['erro']}")

    def importar(self, tipo: str, b: dict[str, Any]) -> tuple[int, dict[str, str]]:
        """Importa a base; devolve (id, {título: coluna interna})."""
        [base] = self.bases.create_bases([{
            "tipo": tipo, "nome": tipo, "arquivo_caminho": str(self.pasta / b["arquivo"]),
            "header_linha_inicial": b.get("linha_cabecalho", 1),
            "header_coluna_inicial": b.get("coluna_inicial", 1),
        }])
        self.bases.enqueue_ingest(base["id"])
        self._rodar("ingest_jobs", lambda r: self.bases.process_ingest(int(r["base_id"])))
        titulos: dict[str, str] = {}
        for col in self.bases.get_columns(base["id"]):
            titulos.setdefault(str(col["excel_name"]).strip(), col["sqlite_name"])
        return int(base["id"]), titulos

    def conciliar(self) -> list[dict[str, Any]]:
        a, ta = self.importar("CONTABIL", self.cfg["base_a"])
        b, tb = self.importar("FISCAL", self.cfg["base_b"])
        rec, chaves = self.cfg["conciliacao"], self.cfg["chave"]
        conf = self.configs.create_conciliacao(
            nome="caso", base_contabil_id=a, base_fiscal_id=b,
            chaves_contabil={f"CHAVE_{i}": [ta[t] for t in k["a"]] for i, k in enumerate(chaves, 1)},
            chaves_fiscal={f"CHAVE_{i}": [tb[t] for t in k["b"]] for i, k in enumerate(chaves, 1)},
            coluna_conciliacao_contabil=ta[rec["valor_a"]],
            coluna_conciliacao_fiscal=tb[rec["valor_b"]],
            inverter_sinal_fiscal=bool(rec.get("inverter")),
            limite_diferenca_imaterial=float(rec.get("limite", 0)),
        )
        corpo: dict[str, Any] = {"configConciliacaoId": conf["id"], "nome": "caso"}
        if e := self.cfg.get("estorno"):
            corpo["configEstornoId"] = self.configs.create_estorno(
                nome="e", base_id=a, coluna_a=ta[e["estorno_c"]], coluna_b=ta[e["documento"]],
                coluna_soma=ta[e["valor"]])["id"]
        if c := self.cfg.get("cancelamento"):
            corpo["configCancelamentoId"] = self.configs.create_cancelamento(
                nome="c", base_id=b, coluna_indicador=tb[c["coluna"]],
                valor_cancelado=c["valor"])["id"]
        job = self.concil.create_job(corpo)
        self._rodar("jobs_conciliacao", self.concil.process)
        gab = self.cfg["gabarito"]
        linhas: list[dict[str, Any]] = []
        for lado, base_id, titulos, valor in (
            ("A", a, ta, "value_a"), ("B", b, tb, "value_b"),
        ):
            id_col = titulos[gab.get(f"id_{lado.lower()}", gab["id"])]
            col_valor = titulos[rec["valor_a" if lado == "A" else "valor_b"]]
            tabela = self.bases.get_base(base_id)["tabela_sqlite"]  # type: ignore[index]
            with self.data.use() as con:
                linhas += [
                    {"lado": lado, "id": str(r[0]).strip(), "status": r[1], "grupo": r[2],
                     "chave": r[3], "valor": r[4]}
                    for r in con.execute(
                        f'SELECT t."{id_col}", r.status, r.grupo, r."CHAVE_1", '
                        f'TRY_CAST(t."{col_valor}" AS DOUBLE) '
                        f'FROM "{tabela}" t LEFT JOIN "conciliacao_result_{job["id"]}" r '
                        f"ON r.origem = '{lado}' AND r.row_id = t.rowid"
                    ).fetchall()
                ]
        return linhas

    def contador(self) -> list[dict[str, Any]]:
        """Lê a classificação do contador; os dois lados podem estar na mesma aba."""
        gab = self.cfg["gabarito"]
        grupos = {_norm(k): v for k, v in (gab.get("grupos") or {}).items()}
        linhas: list[dict[str, Any]] = []
        lidas: dict[str, dict[str, str]] = {}
        for lado in ("A", "B"):
            aba = gab[f"aba_{lado.lower()}"]
            with self.data.use() as con:
                tabela = f"gabarito_{len(lidas)}"
                if aba not in lidas:
                    spec = IngestSpec(
                        header_row=gab.get("linha_cabecalho", 1),
                        start_col=gab.get("coluna_inicial", 1), sheet=aba)
                    caminho = str(self.pasta / gab["arquivo"])
                    ingest(con, caminho, tabela, spec)
                    colunas = {"": tabela}
                    for t, s in column_mapping(con, caminho, spec):
                        colunas.setdefault(t.strip(), s)
                    lidas[aba] = colunas
                cols = lidas[aba]
                filtro, params = "", []
                if fonte := gab.get("fonte"):
                    filtro = f' WHERE trim("{cols[fonte]}") = ?'
                    params = [gab[f"fonte_{lado.lower()}"]]
                valor = cols.get(gab.get("valor", ""), None)
                sel_valor = f'TRY_CAST("{valor}" AS DOUBLE)' if valor else "NULL"
                for r in con.execute(
                    f'SELECT "{cols[gab["id"]]}", "{cols[gab["status"]]}", '
                    f'"{cols[gab["grupo"]]}", {sel_valor} FROM "{cols[""]}"{filtro}', params,
                ).fetchall():
                    linhas.append({"lado": lado, "id": str(r[0]).strip(), "status": r[1],
                                   "grupo": grupos.get(_norm(r[2])), "valor": r[3]})
        return linhas


def rodar_caso(pasta: Path) -> Comparacao:
    """Importa, concilia e compara o caso da pasta. O banco temporário fica nela e é apagado."""
    with tempfile.TemporaryDirectory(prefix=".trabalho_", dir=pasta) as tmp:
        caso = _Caso(pasta, Path(tmp))
        try:
            return comparar(caso.contador(), caso.conciliar())
        finally:
            caso.data.close()


def gravar_divergencias(comp: Comparacao, aceitas: dict[tuple[str, str], str], path: Path) -> None:
    import xlsxwriter

    cols = ["lado", "id", "valor", "contador", "app", "grupo_contador", "grupo_app", "chave"]
    wb = xlsxwriter.Workbook(str(path))
    ws = wb.add_worksheet("Divergências")
    ws.write_row(0, 0, [*cols, "motivo aceito"], wb.add_format({"bold": True}))
    for i, d in enumerate(comp.divergencias, 1):
        ws.write_row(i, 0, [*(d[c] for c in cols), aceitas.get((d["lado"], d["id"]), "")])
    wb.close()


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("uso: python -m altool.tools.gabarito <pasta do caso>")
        return 2
    pasta = Path(argv[0])
    comp, aceitas = rodar_caso(pasta), ler_aceitas(pasta)
    abertas = [d for d in comp.divergencias if (d["lado"], d["id"]) not in aceitas]

    def pct(parte: float, todo: float) -> str:
        return f"{parte / todo:.3%}" if todo else "-"

    print(f"Linhas: {comp.iguais} de {comp.total} iguais ({pct(comp.iguais, comp.total)})")
    print(f"Valor:  {comp.valor_igual:.2f} de {comp.valor_total:.2f} "
          f"({pct(comp.valor_igual, comp.valor_total)})")
    print("\ncontador -> app: linhas")
    for (sc, sa), n in sorted(comp.matriz.items(), key=lambda x: -x[1]):
        print(f"  {sc} -> {sa}: {n}")
    print(f"\nDivergências: {len(comp.divergencias)} ({len(abertas)} sem explicação)")
    gravar_divergencias(comp, aceitas, pasta / "divergencias.xlsx")
    return 1 if abertas else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
