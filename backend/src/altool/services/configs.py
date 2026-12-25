"""ConfigsService — CRUD de configs de conciliação/estorno/cancelamento/mapeamento.

Conciliação: a configuração guarda quais chaves usa (`configs_conciliacao_keys`) e lê as colunas
delas a cada consulta (`chaves_atuais`), para que editar uma chave valha na próxima conciliação.
As colunas gravadas (`chaves_contabil`/`chaves_fiscal`) servem às configurações antigas.
Convenções: GET lista = array puro; create = 201; delete = 204 sem corpo.
"""

from __future__ import annotations

import json
import math
from typing import Any

from ..domain.chaves import colunas_na_b
from ..metadata.store import MetadataStore
from .keys import KeysService, exigir_chave, exigir_par
from .nomes_de_coluna import limpar, manter, outros_nomes

_CITACOES = ("keys_pair_id", "contabil_key_id", "fiscal_key_id")
Citacao = tuple[str, int]  # (campo, id) de um par ou de uma chave que a regra cita


def _identificadores(gravados: list[Any]) -> list[str]:
    """Um nome por chave, na ordem dada. Repetido ou vazio, uma chave tomaria o lugar da outra:
    aí todos são refeitos. Sem repetição, ficam como estão."""
    nomes = [str(n or "") for n in gravados]
    # No resultado cada nome é uma coluna, e o banco não distingue maiúsculas.
    if all(nomes) and len({n.lower() for n in nomes}) == len(nomes):
        return nomes
    return [f"CHAVE_{i}" for i in range(1, len(nomes) + 1)]


def _ordem(enviada: Any) -> float | None:
    """A prioridade da chave. Com fração vale a fração: cortá-la trocaria as chaves de lugar."""
    if enviada is None:
        return None
    try:
        ordem = float(enviada)
    except (TypeError, ValueError):
        ordem = math.nan
    if not math.isfinite(ordem):
        raise ValueError("A ordem de uma chave precisa ser um número.")
    return ordem


def _citacoes(chave: Any) -> list[Citacao]:
    return [(campo, int(chave[campo])) for campo in _CITACOES if chave[campo]]


def _com_usos(tabela: str, coluna: str, etapa: str) -> str:
    """As regras, cada uma com quantas conciliações da lista a usam.

    A etapa que ficou de fora não usou a regra escolhida; sem "etapas" (versão antiga), usou.
    `usos_sem_copia`: as já feitas que não têm fotografia, e ainda precisam da regra para exportar.
    """
    usam = (f"(SELECT count(*) FROM jobs_conciliacao j WHERE j.{coluna} = c.id "
            f"""AND (coalesce(j.etapas, '') = '' OR instr(j.etapas, '"{etapa}"') > 0)""")
    return (
        f"SELECT c.*, {usam}) AS usos, "
        f"{usam} AND j.status = 'DONE' AND coalesce(j.fotografia, '') = '') AS usos_sem_copia "
        f"FROM {tabela} c ORDER BY c.id DESC"
    )


def _usadas_no_estorno(regra: Any) -> dict[str, list[str]]:
    """O estorno é feito só na Base A."""
    return {"a": [regra["coluna_a"], regra["coluna_b"], regra["coluna_soma"]], "b": []}


def _usadas_no_cancelamento(regra: Any) -> dict[str, list[str]]:
    """O cancelamento é feito só na Base B."""
    return {"a": [], "b": [regra["coluna_indicador"]]}


def _exigir_colunas(body: dict[str, Any], *campos: str) -> None:
    for campo in campos:
        if not body.get(campo):
            raise ValueError(f"{campo} é obrigatória")


class ConfigNotFound(Exception):
    pass


class ConfigsService:
    def __init__(self, store: MetadataStore, keys: KeysService | None = None) -> None:
        self._store = store
        self._keys = keys or KeysService(store)

    # ============================================================ conciliação
    def list_conciliacao(self) -> list[dict[str, Any]]:
        rows = self._store.query_all(
            _com_usos("configs_conciliacao", "config_conciliacao_id", "conciliacao"))
        # Sem a regra: outra janela a excluiu depois de a lista ser lida.
        return [{**regra, "usos": r["usos"], "usos_sem_copia": r["usos_sem_copia"]}
                for r in rows if (regra := self.get_conciliacao(int(r["id"])))]

    def get_conciliacao(
        self, config_id: int, *, como_antes: bool = False
    ) -> dict[str, Any] | None:
        """`como_antes`: ver `chaves_atuais`."""
        # A regra está em várias consultas: a transação impede que outra janela a mude no meio.
        with self._store.tx():
            row = self._store.query_one(
                "SELECT * FROM configs_conciliacao WHERE id = ?", (config_id,))
            if row is None:
                return None
            d = dict(row)
            d["chaves_contabil"], d["chaves_fiscal"] = self.chaves_atuais(
                config_id, como_antes=como_antes)
            d["inverter_sinal_fiscal"] = bool(d["inverter_sinal_fiscal"])
            d["keys"], _ = self._expanded_keys(config_id, como_antes=como_antes)
            d["outrosNomes"] = outros_nomes(
                self._store, ("conciliacao", config_id),
                # As chaves lidas "como antes" têm outros nomes: aí se lê de novo.
                self._usadas_na_conciliacao(config_id, None if como_antes else d))
            return d

    def _usadas_na_conciliacao(
        self, config_id: int, lida: dict[str, Any] | None = None
    ) -> dict[str, list[str]]:
        """As colunas que são da própria regra: as de valor e as de chave sem chave cadastrada.

        As outras são das chaves, e os nomes delas ficam com elas. `lida`: a regra já com
        `chaves_contabil`, `chaves_fiscal` e `keys`, para não as ler de novo.
        """
        if lida is None:
            a, b = self.chaves_atuais(config_id)
            keys = self._expanded_keys(config_id)[0]
        else:
            a, b, keys = lida["chaves_contabil"], lida["chaves_fiscal"], lida["keys"]
        row = self._store.query_one(
            "SELECT coluna_conciliacao_contabil a, coluna_conciliacao_fiscal b "
            "FROM configs_conciliacao WHERE id=?", (config_id,))
        usadas = {"a": [row["a"]], "b": [row["b"]]}  # type: ignore[index]
        em_b = {kid: colunas_na_b(a.get(kid, []), b.get(kid)) for kid in {**a, **b}}
        chaves = {"a": a, "b": em_b}
        cadastradas = {k["key_identifier"]: k["keys_pair"] or k for k in keys}
        for lado, campo in (("a", "contabil_key"), ("b", "fiscal_key")):
            for kid, colunas in chaves[lado].items():
                if not (cadastradas.get(kid, {}).get(campo) or {}).get("columns"):
                    usadas[lado] += colunas
        return usadas

    def chaves_atuais(
        self, config_id: int, *, como_antes: bool = False
    ) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
        """({chave: colunas de A}, {chave: colunas de B}), na ordem de prioridade.

        `como_antes`: os nomes como foram gravados, mesmo repetidos, que é como o app que não
        guardava a fotografia lia a regra.
        """
        with self._store.tx():
            row = self._store.query_one(
                "SELECT chaves_contabil, chaves_fiscal FROM configs_conciliacao WHERE id=?",
                (config_id,))
            usadas, refeitas = self._expanded_keys(config_id, como_antes=como_antes)
        gravadas_a = json.loads((row and row["chaves_contabil"]) or "{}")
        gravadas_b = json.loads((row and row["chaves_fiscal"]) or "{}")
        if not usadas:
            return gravadas_a, gravadas_b
        if refeitas:  # as colunas gravadas num nome podem ser de outra chave
            gravadas_a, gravadas_b = {}, {}
        a: dict[str, list[str]] = {}
        b: dict[str, list[str]] = {}
        for k in usadas:
            par, kid = k["keys_pair"] or k, k["key_identifier"]
            # Chave excluída por uma versão anterior do app: valem as colunas gravadas.
            a[kid] = (par["contabil_key"] or {}).get("columns") or gravadas_a.get(kid, [])
            b[kid] = (par["fiscal_key"] or {}).get("columns") or gravadas_b.get(kid, [])
        return a, b

    def create_conciliacao_from_body(self, body: dict[str, Any]) -> dict[str, Any]:
        chaves_c, chaves_f, key_rows = self._resolve_keys(body.get("keys") or [])
        if not key_rows:
            raise ValueError("keys é obrigatório (>=1)")
        cid = self._insert_conciliacao(body, chaves_c, chaves_f, key_rows)
        return self.get_conciliacao(cid)  # type: ignore[return-value]

    def update_conciliacao(self, config_id: int, body: dict[str, Any]) -> dict[str, Any]:
        # Ler, resolver e gravar na mesma transação: o que se leu ainda vale na hora de gravar.
        with self._store.tx() as con:
            if not con.execute(
                    "SELECT 1 FROM configs_conciliacao WHERE id=?", (config_id,)).fetchone():
                raise ConfigNotFound()
            chaves_c, chaves_f, key_rows = self._resolve_keys(
                body.get("keys") or [], self._colunas_citadas(config_id))
            con.execute(
                "UPDATE configs_conciliacao SET nome=?, base_contabil_id=?, base_fiscal_id=?, "
                "chaves_contabil=?, chaves_fiscal=?, coluna_conciliacao_contabil=?, "
                "coluna_conciliacao_fiscal=?, inverter_sinal_fiscal=?, "
                "limite_diferenca_imaterial=?, updated_at=datetime('now') WHERE id=?",
                (body.get("nome"), body.get("base_contabil_id"), body.get("base_fiscal_id"),
                 json.dumps(chaves_c), json.dumps(chaves_f),
                 body.get("coluna_conciliacao_contabil"), body.get("coluna_conciliacao_fiscal"),
                 1 if body.get("inverter_sinal_fiscal") else 0,
                 float(body.get("limite_diferenca_imaterial") or 0), config_id),
            )
            # O que a regra já citava não é conferido: uma antiga que perdeu chave ainda se edita.
            citadas = {c for r in con.execute(
                "SELECT * FROM configs_conciliacao_keys WHERE config_conciliacao_id=?", (config_id,))
                for c in _citacoes(r)}
            con.execute("DELETE FROM configs_conciliacao_keys WHERE config_conciliacao_id=?", (config_id,))
            self._insert_keys(con, config_id, key_rows, citadas)
            manter(con, ("conciliacao", config_id), self._usadas_na_conciliacao(config_id))
            return self.get_conciliacao(config_id)  # type: ignore[return-value]

    def delete_conciliacao(self, config_id: int) -> None:
        with self._store.tx() as con:
            con.execute("DELETE FROM configs_conciliacao_keys WHERE config_conciliacao_id=?", (config_id,))
            con.execute("DELETE FROM configs_conciliacao WHERE id=?", (config_id,))
            limpar(con)

    # ---- interno: usado pelo ConciliacaoService (chaves diretas, sem keys UI)
    def create_conciliacao(
        self, *, nome: str, base_contabil_id: int, base_fiscal_id: int,
        chaves_contabil: dict[str, list[str]], chaves_fiscal: dict[str, list[str]],
        coluna_conciliacao_contabil: str, coluna_conciliacao_fiscal: str,
        inverter_sinal_fiscal: bool = False, limite_diferenca_imaterial: float = 0.0,
    ) -> dict[str, Any]:
        body = {
            "nome": nome, "base_contabil_id": base_contabil_id, "base_fiscal_id": base_fiscal_id,
            "coluna_conciliacao_contabil": coluna_conciliacao_contabil,
            "coluna_conciliacao_fiscal": coluna_conciliacao_fiscal,
            "inverter_sinal_fiscal": inverter_sinal_fiscal,
            "limite_diferenca_imaterial": limite_diferenca_imaterial,
        }
        cid = self._insert_conciliacao(body, chaves_contabil, chaves_fiscal, [])
        return self.get_conciliacao(cid)  # type: ignore[return-value]

    def _insert_conciliacao(
        self, body: dict[str, Any], chaves_c: dict, chaves_f: dict, key_rows: list[dict]
    ) -> int:
        with self._store.tx() as con:
            cur = con.execute(
                "INSERT INTO configs_conciliacao (nome, base_contabil_id, base_fiscal_id, "
                "chaves_contabil, chaves_fiscal, coluna_conciliacao_contabil, "
                "coluna_conciliacao_fiscal, inverter_sinal_fiscal, limite_diferenca_imaterial) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (body.get("nome"), body.get("base_contabil_id"), body.get("base_fiscal_id"),
                 json.dumps(chaves_c), json.dumps(chaves_f),
                 body.get("coluna_conciliacao_contabil"), body.get("coluna_conciliacao_fiscal"),
                 1 if body.get("inverter_sinal_fiscal") else 0,
                 float(body.get("limite_diferenca_imaterial") or 0)),
            )
            cid = int(cur.lastrowid or 0)
            self._insert_keys(con, cid, key_rows)
        return cid

    def _insert_keys(
        self, con: Any, config_id: int, key_rows: list[dict], citadas: set[Citacao] | None = None
    ) -> None:
        for kr in key_rows:
            for campo, citado in _citacoes(kr):
                if (campo, citado) in (citadas or ()):
                    continue
                if campo == "keys_pair_id":
                    exigir_par(con, citado)
                else:
                    exigir_chave(con, campo, citado)
            con.execute(
                "INSERT INTO configs_conciliacao_keys (config_conciliacao_id, key_identifier, "
                "keys_pair_id, contabil_key_id, fiscal_key_id, ordem) VALUES (?,?,?,?,?,?)",
                (config_id, kr["key_identifier"], kr.get("keys_pair_id"),
                 kr.get("contabil_key_id"), kr.get("fiscal_key_id"), kr.get("ordem", 0)),
            )

    def _colunas_citadas(self, config_id: int) -> dict[Citacao, tuple[list[str], list[str]]]:
        """Por citação da regra, as colunas de A e de B que valem hoje."""
        a, b = self.chaves_atuais(config_id)
        return {c: (a.get(k["key_identifier"], []), b.get(k["key_identifier"], []))
                for k in self._expanded_keys(config_id)[0] for c in _citacoes(k)}

    def _resolve_keys(
        self, keys: list[dict], antes: dict[Citacao, tuple[list[str], list[str]]] | None = None
    ) -> tuple[dict, dict, list[dict]]:
        """`antes`: o que a regra já citava. De chave que sumiu, as colunas gravadas são tudo o
        que sobrou: salvar de novo não as apaga."""
        antes = antes or {}
        rows: list[dict] = []
        colunas: list[tuple[list[str], list[str]]] = []
        for i, k in enumerate(keys):
            if k.get("keys_pair_id"):
                par = int(k["keys_pair_id"])
                sumiu = ("keys_pair_id", par) in antes and self._keys.get_pair(par) is None
                cols = {"contabil": [], "fiscal": []} if sumiu else self._keys.pair_columns(par)
                cc, fc = cols["contabil"], cols["fiscal"]
                de_a = de_b = ("keys_pair_id", par)
            elif k.get("contabil_key_id") and k.get("fiscal_key_id"):
                cc = (self._keys.get_key(int(k["contabil_key_id"])) or {}).get("columns", [])
                fc = (self._keys.get_key(int(k["fiscal_key_id"])) or {}).get("columns", [])
                de_a = ("contabil_key_id", int(k["contabil_key_id"]))
                de_b = ("fiscal_key_id", int(k["fiscal_key_id"]))
            else:
                raise ValueError("cada key precisa de keys_pair_id ou contabil_key_id+fiscal_key_id")
            colunas.append((cc or antes.get(de_a, ([], []))[0], fc or antes.get(de_b, ([], []))[1]))
            ordem = _ordem(k.get("ordem", i))
            rows.append({"key_identifier": k.get("key_identifier"),
                         "keys_pair_id": k.get("keys_pair_id"),
                         "contabil_key_id": k.get("contabil_key_id"),
                         "fiscal_key_id": k.get("fiscal_key_id"), "ordem": ordem})
        # Os nomes são dados na ordem em que as chaves serão lidas: por "ordem", a vazia primeiro.
        na_ordem = sorted(zip(rows, colunas),
                          key=lambda x: (x[0]["ordem"] is not None, x[0]["ordem"] or 0))
        nomes = _identificadores([row["key_identifier"] for row, _ in na_ordem])
        chaves_c: dict[str, list[str]] = {}
        chaves_f: dict[str, list[str]] = {}
        for nome, (row, (cc, fc)) in zip(nomes, na_ordem):
            row["key_identifier"] = nome
            chaves_c[nome], chaves_f[nome] = cc, fc
        return chaves_c, chaves_f, rows

    def _expanded_keys(
        self, config_id: int, *, como_antes: bool = False
    ) -> tuple[list[dict[str, Any]], bool]:
        """(as chaves da regra, na ordem de prioridade; se os nomes delas foram refeitos)."""
        rows = self._store.query_all(
            "SELECT * FROM configs_conciliacao_keys WHERE config_conciliacao_id = ? "
            "ORDER BY ordem, id", (config_id,),
        )
        out = []
        for r in rows:
            d = dict(r)
            d["keys_pair"] = self._keys.get_pair(d["keys_pair_id"]) if d["keys_pair_id"] else None
            d["contabil_key"] = self._keys.get_key(d["contabil_key_id"]) if d["contabil_key_id"] else None
            d["fiscal_key"] = self._keys.get_key(d["fiscal_key_id"]) if d["fiscal_key_id"] else None
            out.append(d)
        gravados = [d["key_identifier"] for d in out]
        if como_antes or (nomes := _identificadores(gravados)) == gravados:
            return out, False
        for d, nome in zip(out, nomes):
            d["key_identifier"] = nome
        return out, True

    # ============================================================ estorno
    def list_estorno(self) -> list[dict[str, Any]]:
        return [self._com_nomes("estorno", dict(r), _usadas_no_estorno(r))
                for r in self._store.query_all(
                    _com_usos("configs_estorno", "config_estorno_id", "estorno"))]

    def get_estorno(self, config_id: int) -> dict[str, Any] | None:
        row = self._store.query_one("SELECT * FROM configs_estorno WHERE id = ?", (config_id,))
        return self._com_nomes("estorno", dict(row), _usadas_no_estorno(row)) if row else None

    def create_estorno(
        self, *, nome: str, coluna_a: str, coluna_b: str, coluna_soma: str,
        base_id: int | None = None, limite_zero: float = 0.0, ativa: bool = True,
    ) -> dict[str, Any]:
        with self._store.tx() as con:
            cur = con.execute(
                "INSERT INTO configs_estorno (base_id, nome, coluna_a, coluna_b, coluna_soma, "
                "limite_zero, ativa) VALUES (?,?,?,?,?,?,?)",
                (base_id, nome, coluna_a, coluna_b, coluna_soma, float(limite_zero), int(ativa)),
            )
            eid = int(cur.lastrowid or 0)
        return self.get_estorno(eid)  # type: ignore[return-value]

    def update_estorno(self, config_id: int, body: dict[str, Any]) -> dict[str, Any]:
        if self.get_estorno(config_id) is None:
            raise ConfigNotFound()
        _exigir_colunas(body, "coluna_a", "coluna_b", "coluna_soma")
        with self._store.tx() as con:
            con.execute(
                "UPDATE configs_estorno SET nome=?, coluna_a=?, coluna_b=?, coluna_soma=?, "
                "base_id=?, limite_zero=?, ativa=?, updated_at=datetime('now') WHERE id=?",
                (body.get("nome"), body.get("coluna_a"), body.get("coluna_b"),
                 body.get("coluna_soma"), body.get("base_id"),
                 float(body.get("limite_zero") or 0),
                 1 if body.get("ativa", True) else 0, config_id),
            )
            manter(con, ("estorno", config_id), _usadas_no_estorno(body))
        return self.get_estorno(config_id)  # type: ignore[return-value]

    def delete_estorno(self, config_id: int) -> None:
        with self._store.tx() as con:
            con.execute("DELETE FROM configs_estorno WHERE id = ?", (config_id,))
            limpar(con)

    # ============================================================ cancelamento
    def list_cancelamento(self) -> list[dict[str, Any]]:
        return [self._com_nomes("cancelamento", dict(r), _usadas_no_cancelamento(r))
                for r in self._store.query_all(
                    _com_usos("configs_cancelamento", "config_cancelamento_id", "cancelamento"))]

    def get_cancelamento(self, config_id: int) -> dict[str, Any] | None:
        row = self._store.query_one("SELECT * FROM configs_cancelamento WHERE id = ?", (config_id,))
        return (self._com_nomes("cancelamento", dict(row), _usadas_no_cancelamento(row))
                if row else None)

    def create_cancelamento(
        self, *, nome: str, coluna_indicador: str, valor_cancelado: str,
        valor_nao_cancelado: str = "N", base_id: int | None = None, ativa: bool = True,
    ) -> dict[str, Any]:
        with self._store.tx() as con:
            cur = con.execute(
                "INSERT INTO configs_cancelamento (base_id, nome, coluna_indicador, "
                "valor_cancelado, valor_nao_cancelado, ativa) VALUES (?,?,?,?,?,?)",
                (base_id, nome, coluna_indicador, valor_cancelado, valor_nao_cancelado, int(ativa)),
            )
            cid = int(cur.lastrowid or 0)
        return self.get_cancelamento(cid)  # type: ignore[return-value]

    def update_cancelamento(self, config_id: int, body: dict[str, Any]) -> dict[str, Any]:
        if self.get_cancelamento(config_id) is None:
            raise ConfigNotFound()
        _exigir_colunas(body, "coluna_indicador")
        with self._store.tx() as con:
            con.execute(
                "UPDATE configs_cancelamento SET nome=?, coluna_indicador=?, valor_cancelado=?, "
                "valor_nao_cancelado=?, base_id=?, ativa=?, updated_at=datetime('now') WHERE id=?",
                (body.get("nome"), body.get("coluna_indicador"), body.get("valor_cancelado"),
                 body.get("valor_nao_cancelado", "N"), body.get("base_id"),
                 1 if body.get("ativa", True) else 0, config_id),
            )
            manter(con, ("cancelamento", config_id), _usadas_no_cancelamento(body))
        return self.get_cancelamento(config_id)  # type: ignore[return-value]

    def delete_cancelamento(self, config_id: int) -> None:
        with self._store.tx() as con:
            con.execute("DELETE FROM configs_cancelamento WHERE id = ?", (config_id,))
            limpar(con)

    def _com_nomes(
        self, dono: str, regra: dict[str, Any], usadas: dict[str, list[str]]
    ) -> dict[str, Any]:
        regra["outrosNomes"] = outros_nomes(self._store, (dono, int(regra["id"])), usadas)
        return regra

    # ============================================================ mapeamento
    def list_mapeamento(self) -> list[dict[str, Any]]:
        # O mapeamento não é uma etapa: vale na conciliação.
        rows = self._store.query_all(
            _com_usos("configs_mapeamento_bases", "config_mapeamento_id", "conciliacao"))
        return [self._parse_map(dict(r)) for r in rows]

    def get_mapeamento(self, config_id: int) -> dict[str, Any] | None:
        row = self._store.query_one("SELECT * FROM configs_mapeamento_bases WHERE id = ?", (config_id,))
        return self._parse_map(dict(row)) if row else None

    def create_mapeamento(
        self, *, nome: str, base_contabil_id: int, base_fiscal_id: int, mapeamentos: Any,
    ) -> dict[str, Any]:
        maps = mapeamentos if isinstance(mapeamentos, list) else json.loads(mapeamentos or "[]")
        with self._store.tx() as con:
            cur = con.execute(
                "INSERT INTO configs_mapeamento_bases (nome, base_contabil_id, base_fiscal_id, "
                "mapeamentos) VALUES (?,?,?,?)",
                (nome, base_contabil_id, base_fiscal_id, json.dumps(maps)),
            )
            mid = int(cur.lastrowid or 0)
        return self.get_mapeamento(mid)  # type: ignore[return-value]

    def update_mapeamento(self, config_id: int, body: dict[str, Any]) -> dict[str, Any]:
        if self.get_mapeamento(config_id) is None:
            raise ConfigNotFound()
        maps = body.get("mapeamentos")
        maps = maps if isinstance(maps, list) else json.loads(maps or "[]")
        with self._store.tx() as con:
            con.execute(
                "UPDATE configs_mapeamento_bases SET nome=?, base_contabil_id=?, base_fiscal_id=?, "
                "mapeamentos=?, updated_at=datetime('now') WHERE id=?",
                (body.get("nome"), body.get("base_contabil_id"), body.get("base_fiscal_id"),
                 json.dumps(maps), config_id),
            )
        return self.get_mapeamento(config_id)  # type: ignore[return-value]

    def delete_mapeamento(self, config_id: int) -> None:
        with self._store.tx() as con:
            con.execute("DELETE FROM configs_mapeamento_bases WHERE id = ?", (config_id,))

    @staticmethod
    def _parse_map(d: dict[str, Any]) -> dict[str, Any]:
        d["mapeamentos"] = json.loads(d.get("mapeamentos") or "[]")
        return d
