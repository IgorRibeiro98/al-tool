"""A fotografia de uma conciliação: bases, colunas, chaves e regras que ela usa.

Fica gravada no job. O export e a busca leem daqui: mudar a base ou a configuração depois não
altera uma conciliação já feita.

    {"etapas": [...], "base_a": lado | None, "base_b": lado | None, "chaves": [...], ...}
    lado = {"nome", "tabela", "colunas", "partes": [{"id", "nome", "periodo"}, ...]}

`nomes` diz que colunas da regra têm outro nome nestas bases (`Traducao.trocas`); tudo o mais já
está com o nome da base. Fotografia sem ele é de antes, e nada foi trocado.

`base_a` é None quando nenhuma etapa usa a Base A (idem para a B). Com mais de uma parte, `tabela`
é a do job, com as bases juntas (`engine.uniao`).
"""

from __future__ import annotations

import json
from collections.abc import Collection, Mapping
from typing import Any

from ..domain.chaves import colunas_na_b
from ..engine.uniao import TITULO_ORIGEM, TITULO_PERIODO, colunas_extras
from ..metadata.store import MetadataStore
from . import verificacao
from .configs import ConfigsService

ESTORNO, CANCELAMENTO, CONCILIACAO = "estorno", "cancelamento", "conciliacao"
ETAPAS = (ESTORNO, CANCELAMENTO, CONCILIACAO)
LADOS = ("base_a", "base_b")


def etapas(job: Any) -> list[str]:
    """As etapas do job, na ordem em que rodam. Job antigo: conciliação e as regras escolhidas."""
    if job["etapas"]:
        gravadas = json.loads(job["etapas"])
        return [e for e in ETAPAS if e in gravadas]
    return [e for e in ETAPAS if e == CONCILIACAO or job[f"config_{e}_id"]]


def partes(lado: dict[str, Any] | None) -> list[dict[str, Any]]:
    """As bases de um lado, também em fotografias de antes de "partes" existir."""
    if lado is None:
        return []
    return lado.get("partes") or [{"id": lado["id"], "nome": lado.get("nome"), "periodo": None}]


def rotulo_da_base(base: dict[str, Any]) -> str:
    """"Razão, 11/2025": bases de meses diferentes costumam ter o mesmo nome."""
    return ", ".join(x for x in (base["nome"], base["periodo"]) if x)


class Fotografo:
    def __init__(self, store: MetadataStore, configs: ConfigsService) -> None:
        self._store = store
        self._configs = configs

    # ------------------------------------------------------------------ bases
    def colunas(self, base_id: object) -> list[dict[str, Any]]:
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

    def titulos_da_regra(self, job: Any, lado: str) -> dict[str, str]:
        """{coluna: título} nas bases com que as regras foram criadas; a de conciliação manda."""
        etapa, coluna = {"base_a": (ESTORNO, "base_contabil_id"),
                         "base_b": (CANCELAMENTO, "base_fiscal_id")}[lado]
        config = self._config(job) if CONCILIACAO in etapas(job) else {}
        donas = ((self.regra_da_etapa(job, etapa) or {}).get("base_id"), config.get(coluna))
        return {c["nome"]: c["titulo"] for dona in donas for c in self.colunas(dona)}

    def ids(self, job: Any, *, tolerante: bool = False) -> dict[str, list[int]]:
        """As bases de cada lado que alguma etapa usa: as do job ou, sem escolha, as da regra.

        `tolerante`: para a lista. Lado sem base, ou que dependia de uma regra excluída, vem vazio
        em vez de levantar erro.
        """
        rodar = etapas(job)
        config: dict[str, Any] | None = {}
        if CONCILIACAO in rodar:
            config = (self._configs.get_conciliacao(int(job["config_conciliacao_id"] or 0))
                      if tolerante else self._config(job))
        regras = {"base_a": self.regra_da_etapa(job, ESTORNO),
                  "base_b": self.regra_da_etapa(job, CANCELAMENTO)}
        out: dict[str, list[int]] = {}
        for lado, regra, coluna, tipo, nome in (
            ("base_a", ESTORNO, "base_contabil_id", "bases_a", "contábil"),
            ("base_b", CANCELAMENTO, "base_fiscal_id", "bases_b", "fiscal"),
        ):
            out[lado] = []
            if CONCILIACAO not in rodar and regra not in rodar:
                continue
            varias = json.loads(job[tipo]) if job[tipo] else []
            uma = job[f"{coluna}_override"] or (None if config is None else (
                config.get(coluna) or (regras[lado] or {}).get("base_id")))
            out[lado] = [int(i) for i in varias] or ([int(uma)] if uma else [])
            if not out[lado] and not tolerante:
                raise ValueError(f"Escolha a base {nome}.")
        return out

    def bases(self, job: Any, *, so_lidas: bool = False) -> dict[str, list[dict[str, Any]]]:
        """Cada base participante, com nome, período, tabela atual e colunas.

        `so_lidas`: sem as que ainda não foram importadas, em vez de levantar erro por elas.
        """
        return {lado: [self._base(i) for i in ids if not so_lidas or not self._por_ler(i)]
                for lado, ids in self.ids(job).items()}

    def lidas(self, ids: Collection[int]) -> list[dict[str, Any]]:
        """As de `ids` que existem e já foram importadas, uma vez cada, na ordem dada."""
        existem = {int(r["id"]) for r in self._store.query_all("SELECT id FROM bases")}
        return [self._base(i) for i in dict.fromkeys(ids)
                if i in existem and not self._por_ler(i)]

    def _por_ler(self, base_id: int) -> bool:
        """A base existe e ainda não foi importada. Da excluída, quem fala é `_base`."""
        return self._store.query_one(
            "SELECT 1 FROM bases b WHERE id=? AND (coalesce(tabela_sqlite, '') = '' OR NOT EXISTS "
            "(SELECT 1 FROM base_columns WHERE base_id = b.id))", (base_id,)) is not None

    def importadas(self, job: Any) -> bool:
        return all(self._store.query_one(
            "SELECT 1 FROM bases WHERE id=? AND tabela_sqlite <> ''", (i,))
            for ids in self.ids(job).values() for i in ids)

    def _base(self, base_id: int) -> dict[str, Any]:
        row = self._store.query_one(
            "SELECT nome, periodo, tabela_sqlite FROM bases WHERE id=?", (base_id,))
        if row is None:
            raise ValueError("Uma das bases da configuração foi excluída. Escolha outra.")
        nome, colunas = str(row["nome"] or f"Base {base_id}"), self.colunas(base_id)
        if not row["tabela_sqlite"] or not colunas:
            raise ValueError(f'A base "{nome}" ainda não foi importada.')
        return {"id": base_id, "nome": nome, "periodo": row["periodo"] or None,
                "tabela": str(row["tabela_sqlite"]), "colunas": colunas}

    @staticmethod
    def _lado(bases: list[dict[str, Any]], tabela_do_job: str) -> dict[str, Any] | None:
        if not bases:
            return None
        ids = [{k: b[k] for k in ("id", "nome", "periodo")} for b in bases]
        if len(bases) == 1:
            [b] = bases
            return {"nome": b["nome"], "tabela": b["tabela"], "colunas": b["colunas"], "partes": ids}
        juntas: dict[str, dict[str, Any]] = {}
        for b in bases:
            for c in b["colunas"]:
                if c["monetaria"] or c["nome"] not in juntas:
                    juntas[c["nome"]] = {**juntas.get(c["nome"], c), "monetaria":
                                         c["monetaria"] or juntas.get(c["nome"], c)["monetaria"]}
        extras = [{"nome": n, "titulo": t, "monetaria": False, "derivada": None} for n, t in
                  zip(colunas_extras(juntas), (TITULO_ORIGEM, TITULO_PERIODO))]
        return {"nome": " + ".join(b["nome"] for b in bases), "tabela": tabela_do_job,
                "colunas": [*juntas.values(), *extras], "partes": ids,
                "origem": extras[0]["nome"], "periodo": extras[1]["nome"]}

    # ------------------------------------------------------------- fotografia
    def com_regra(self, job: Any, *, como_antes: bool = False) -> dict[str, Any]:
        """O job com a regra de conciliação lida uma vez, em `regra`.

        Conferência, bases e fotografia saem dela: outra janela pode salvar a regra no meio, e a
        conciliação não pode misturar duas versões. `como_antes`: ver `chaves_atuais`.
        """
        lido = dict(job)
        if CONCILIACAO in etapas(lido):
            lido["regra"] = self._configs.get_conciliacao(
                int(lido["config_conciliacao_id"] or 0), como_antes=como_antes)
        return lido

    def _config(self, job: Any) -> dict[str, Any]:
        config = (job["regra"] if "regra" in job.keys()
                  else self._configs.get_conciliacao(int(job["config_conciliacao_id"] or 0)))
        if config is None:
            raise ValueError("config de conciliação não encontrada")
        return config

    def regra_da_etapa(self, job: Any, etapa: str) -> dict[str, Any] | None:
        """A de estorno ou de cancelamento, se o job roda essa etapa."""
        config_id = job[f"config_{etapa}_id"]
        if not config_id or etapa not in etapas(job):
            return None
        obter = {ESTORNO: self._configs.get_estorno, CANCELAMENTO: self._configs.get_cancelamento}
        return obter[etapa](int(config_id))

    def montar(
        self, job: Any, bases: dict[str, list[dict[str, Any]]] | None = None, *,
        nomes: Mapping[str, Mapping[str, str]] = {},
        fora_do_mapeamento: Mapping[str, Collection[str]] = {}, sem_fotografia: bool = False,
    ) -> dict[str, Any]:
        """`nomes`, {lado: {coluna da regra: o nome dela nas bases}}; as outras ficam como estão.
        `fora_do_mapeamento`, {lado: colunas da regra}: os pares com uma delas não valem.

        `sem_fotografia`: o resultado já existe e as chaves dele saem da própria tabela; as da
        regra de hoje só ligam as colunas do Comparativo, e podem nem existir mais."""
        def na_a(coluna: str) -> str:
            return nomes.get("base_a", {}).get(coluna, coluna)

        def na_b(coluna: str) -> str:
            return nomes.get("base_b", {}).get(coluna, coluna)

        bases = bases or self.bases(job)
        rodar = etapas(job)
        base_a = self._lado(bases["base_a"], f"conciliacao_{job['id']}_a")
        base_b = self._lado(bases["base_b"], f"conciliacao_{job['id']}_b")
        e, c = self.regra_da_etapa(job, ESTORNO), self.regra_da_etapa(job, CANCELAMENTO)
        foto: dict[str, Any] = {
            "etapas": rodar, "base_a": base_a, "base_b": base_b, "chaves": [],
            # Sem conciliar, o valor é o do estorno; a Base B não tem um.
            "valor_a": na_a(e["coluna_soma"]) if e else None, "valor_b": None,
            "inverter": False, "limite": 0.0, "mapeamentos": [], "mapeamentos_ignorados": [],
            "mapeamentos_sem_titulo": [],
            "estorno": e and {
                "col_a": na_a(e["coluna_a"]), "col_b": na_a(e["coluna_b"]),
                "col_soma": na_a(e["coluna_soma"])},
            "cancelamento": c and {
                "coluna": na_b(c["coluna_indicador"]), "valor_cancelado": c["valor_cancelado"],
                "valor_nao_cancelado": c["valor_nao_cancelado"]},
        }
        if CONCILIACAO not in rodar or base_a is None or base_b is None:
            return foto
        config = self._config(job)
        # As da B antes de traduzir as da A: sem colunas próprias, valem as da regra na A.
        chaves_a, chaves_b = config["chaves_contabil"], config["chaves_fiscal"]
        foto["chaves"] = _chaves(
            {kid: [na_a(x) for x in de_a] for kid, de_a in chaves_a.items()},
            {kid: [na_b(x) for x in colunas_na_b(de_a, chaves_b.get(kid))]
             for kid, de_a in chaves_a.items()}, base_a, base_b)
        if not foto["chaves"] and not sem_fotografia:
            raise ValueError("A configuração não tem nenhuma chave.")
        pares = self.mapeamento(job["config_mapeamento_id"])[0]
        fora = [(x, y) for x, y in pares if x in fora_do_mapeamento.get("base_a", ())
                or y in fora_do_mapeamento.get("base_b", ())]
        foto["mapeamentos_sem_titulo"] = [(na_a(x), na_b(y)) for x, y in fora]
        foto["mapeamentos"], foto["mapeamentos_ignorados"] = verificacao.separar_mapeamento(
            [(na_a(x), na_b(y)) for x, y in pares if (x, y) not in fora],
            {x["nome"] for x in base_a["colunas"]}, {x["nome"] for x in base_b["colunas"]})
        return {
            **foto,
            "valor_a": na_a(config["coluna_conciliacao_contabil"]),
            "valor_b": na_b(config["coluna_conciliacao_fiscal"]),
            "inverter": bool(config["inverter_sinal_fiscal"]),
            "limite": float(config["limite_diferenca_imaterial"] or 0),
        }

    def mapeamento(self, config_id: Any) -> tuple[list[tuple[str, str]], dict[str, int | None]]:
        """Os pares (coluna_contabil, coluna_fiscal) e, por lado, a base com que ele foi criado."""
        m = self._configs.get_mapeamento(int(config_id)) if config_id else None
        pares = [(str(i.get("coluna_contabil") or "").strip(), str(i.get("coluna_fiscal") or "").strip())
                 for i in (m or {}).get("mapeamentos") or []]
        donas = {"base_a": m["base_contabil_id"], "base_b": m["base_fiscal_id"]} if m else {}
        return [(a, b) for a, b in pares if a and b], donas


def _chaves(
    chaves_a: dict[str, list[str]], chaves_b: dict[str, list[str]],
    base_a: dict[str, Any], base_b: dict[str, Any],
) -> list[dict[str, Any]]:
    monetarias_a = {c["nome"] for c in base_a["colunas"] if c["monetaria"]}
    monetarias_b = {c["nome"] for c in base_b["colunas"] if c["monetaria"]}
    out = []
    for kid, cols_a in chaves_a.items():
        cols_b = colunas_na_b(cols_a, chaves_b.get(kid))
        if cols_a and cols_b:
            out.append({"id": kid, "a": cols_a, "b": cols_b, "valores": [
                a in monetarias_a or b in monetarias_b for a, b in zip(cols_a, cols_b)]})
    return out


def pares_ligados(foto: dict[str, Any]) -> list[tuple[str, str]]:
    """Colunas de A e B que são a mesma coisa, da maior prioridade à menor: chaves, `ABS` e
    `Inverter`, e o mapeamento do usuário, que só acrescenta."""
    if not foto["base_a"] or not foto["base_b"]:
        return []
    chaves = [par for k in foto["chaves"] for par in zip(k["a"], k["b"])]
    derivadas_b = {c["derivada"]: c["nome"] for c in foto["base_b"]["colunas"] if c.get("derivada")}
    derivadas = [(c["nome"], derivadas_b[c["derivada"]]) for c in foto["base_a"]["colunas"]
                 if c.get("derivada") in derivadas_b]
    return [*chaves, *derivadas, *((a, b) for a, b in foto["mapeamentos"])]


def colunas_da_regra(foto: dict[str, Any]) -> dict[str, list[str]]:
    """Sem chaves, o que identifica a linha em cada base: documento e estorno; indicador."""
    e, c = foto["estorno"], foto["cancelamento"]
    return {"base_a": [e["col_a"], e["col_b"]] if e else [], "base_b": [c["coluna"]] if c else []}
