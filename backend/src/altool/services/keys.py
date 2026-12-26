"""KeysService (mínimo) — keys_definitions + keys_pairs.

Uma key define as colunas de chave para um base_tipo/subtipo; um pair liga uma key contábil
a uma fiscal. `pair_columns` resolve o par para {contabil: [...], fiscal: [...]} — é o que a
atribuição/conciliação consomem. O router contract-compliant (validações completas) é fatia
separada; aqui fica o suficiente para resolver as chaves.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from ..metadata.store import MetadataStore
from .nomes_de_coluna import limpar, manter, outros_nomes


_CHAVE_SUMIU = "Uma das chaves escolhidas não existe mais."
# Campo do par → (tipo da chave que ele aceita, nome do lado).
_LADOS = {"contabil_key_id": ("CONTABIL", "contábil"), "fiscal_key_id": ("FISCAL", "fiscal")}

# As chaves das regras que existem: uma versão anterior deixava linhas de regra já excluída, e elas
# não seguram chave nenhuma.
_CITADAS = ("configs_conciliacao_keys k JOIN configs_conciliacao c "
            "ON c.id = k.config_conciliacao_id")

_ROTULOS = {"conciliacao": "configuração", "atribuicao": "atribuição"}

# Quem usa um par: regras de conciliação e atribuições que ainda podem rodar. Tudo que não é DONE
# pode: a que falhou o app deixa iniciar de novo.
_USOS = """
    SELECT DISTINCT k.keys_pair_id par, 'conciliacao' tipo, c.id id, c.nome nome
      FROM configs_conciliacao c
      JOIN configs_conciliacao_keys k ON k.config_conciliacao_id = c.id
     WHERE {regras}
    UNION ALL
    SELECT DISTINCT a.keys_pair_id, 'atribuicao', r.id, r.nome
      FROM atribuicao_runs r JOIN atribuicao_run_keys a ON a.atribuicao_run_id = r.id
     WHERE r.status <> 'DONE' AND {atribuicoes}
     ORDER BY tipo DESC, id
"""


def _uso(r: sqlite3.Row) -> dict[str, Any]:
    # Sem nome: a atribuição aparece como na lista delas.
    sem_nome = "Atribuição" if r["tipo"] == "atribuicao" else "Regra"
    return {"tipo": r["tipo"], "id": r["id"], "nome": r["nome"] or f"{sem_nome} #{r['id']}"}


class KeyInUse(Exception):
    """Chave ou par em uso: não pode ser removido. A mensagem diz por quem."""

    def __init__(self, usos: list[dict[str, Any]], pares: list[str] | None = None) -> None:
        self.usos = usos
        quem = [f'par "{p}"' for p in pares or []] + [
            f'{_ROTULOS[u["tipo"]]} "{u["nome"]}"' for u in usos]
        super().__init__(f"Não dá para excluir: em uso por {', '.join(quem)}.")


class KeysService:
    def __init__(self, store: MetadataStore) -> None:
        self._store = store

    # ------------------------------------------------------------- keys: list/update/delete
    def list_keys(
        self, *, base_tipo: str | None = None, base_subtipo: str | None = None,
        nome: str | None = None, page: int = 1, page_size: int = 100,
    ) -> dict[str, Any]:
        where, params = [], []
        for col, val in (("base_tipo", base_tipo), ("base_subtipo", base_subtipo)):
            if val:
                where.append(f"{col} = ?")
                params.append(val)
        if nome:
            where.append("nome LIKE ?")
            params.append(f"%{nome}%")
        clause = (" WHERE " + " AND ".join(where)) if where else ""
        total = self._store.query_one(
            f"SELECT count(*) c FROM keys_definitions{clause}", tuple(params)
        )["c"]  # type: ignore[index]
        offset = (page - 1) * page_size
        rows = self._store.query_all(
            f"SELECT id FROM keys_definitions{clause} ORDER BY id DESC LIMIT ? OFFSET ?",
            tuple(params) + (page_size, offset),
        )
        data = [self.get_key(int(r["id"])) for r in rows]
        return {"data": data, "meta": {"total": total, "page": page, "pageSize": page_size}}

    def update_key(self, key_id: int, body: dict[str, Any]) -> dict[str, Any] | None:
        with self._store.tx() as con:
            cur = con.execute("SELECT * FROM keys_definitions WHERE id=?", (key_id,)).fetchone()
            if cur is None:
                return None
            tipo = body.get("base_tipo", cur["base_tipo"])
            # Quem usa a chave a pôs num lado: com outro tipo, ela ficaria no lado errado.
            if str(tipo).upper() != str(cur["base_tipo"]).upper() and con.execute(
                "SELECT 1 FROM keys_pairs WHERE contabil_key_id=?1 OR fiscal_key_id=?1 "
                f"UNION ALL SELECT 1 FROM {_CITADAS} "
                "WHERE k.contabil_key_id=?1 OR k.fiscal_key_id=?1", (key_id,)
            ).fetchone():
                raise ValueError("Não dá para mudar o tipo de base desta chave, porque um par ou "
                                 "uma regra a usa. Crie outra chave para o outro tipo.")
            con.execute(
                "UPDATE keys_definitions SET nome=?, descricao=?, base_tipo=?, base_subtipo=?, "
                "columns=?, updated_at=datetime('now') WHERE id=?",
                (body.get("nome", cur["nome"]), body.get("descricao", cur["descricao"]), tipo,
                 body.get("base_subtipo", cur["base_subtipo"]),
                 json.dumps(body["columns"]) if "columns" in body else cur["columns"], key_id),
            )
            colunas = body["columns"] if "columns" in body else json.loads(cur["columns"] or "[]")
            manter(con, ("chave", key_id), _nos_dois_lados(colunas))
        return self.get_key(key_id)

    def delete_key(self, key_id: int) -> None:
        dos_pares = "(SELECT id FROM keys_pairs WHERE contabil_key_id=? OR fiscal_key_id=?)"
        # Conferir e apagar na mesma transação: outra janela pode criar um uso no meio.
        with self._store.tx() as con:
            pares = [p["nome"] for p in con.execute(
                "SELECT nome FROM keys_pairs WHERE contabil_key_id=? OR fiscal_key_id=? ORDER BY id",
                (key_id, key_id))]
            linhas = con.execute(_USOS.format(
                regras=f"k.contabil_key_id=? OR k.fiscal_key_id=? OR k.keys_pair_id IN {dos_pares}",
                atribuicoes=f"a.keys_pair_id IN {dos_pares}"), (key_id,) * 6)
            # A mesma regra pode chegar por mais de um par da chave.
            usos = list({(u["tipo"], u["id"]): u for u in map(_uso, linhas)}.values())
            if pares or usos:
                raise KeyInUse(usos, pares)
            con.execute("DELETE FROM keys_definitions WHERE id = ?", (key_id,))
            limpar(con)

    def create_key(
        self, *, nome: str, base_tipo: str, base_subtipo: str | None, columns: list[str],
        descricao: str | None = None,
    ) -> dict[str, Any]:
        with self._store.tx() as con:
            cur = con.execute(
                "INSERT INTO keys_definitions (nome, descricao, base_tipo, base_subtipo, columns) "
                "VALUES (?,?,?,?,?)",
                (nome, descricao, base_tipo, base_subtipo, json.dumps(columns)),
            )
            kid = int(cur.lastrowid or 0)
        return self.get_key(kid)  # type: ignore[return-value]

    def get_key(self, key_id: int) -> dict[str, Any] | None:
        row = self._store.query_one("SELECT * FROM keys_definitions WHERE id = ?", (key_id,))
        if row is None:
            return None
        d = dict(row)
        d["columns"] = json.loads(d["columns"] or "[]")
        d["outrosNomes"] = outros_nomes(
            self._store, ("chave", key_id), _nos_dois_lados(d["columns"]))
        return d

    def create_pair(
        self, *, nome: str, contabil_key_id: int, fiscal_key_id: int,
        descricao: str | None = None,
    ) -> dict[str, Any]:
        with self._store.tx() as con:
            exigir_chave(con, "contabil_key_id", contabil_key_id)
            exigir_chave(con, "fiscal_key_id", fiscal_key_id)
            cur = con.execute(
                "INSERT INTO keys_pairs (nome, descricao, contabil_key_id, fiscal_key_id) "
                "VALUES (?,?,?,?)", (nome, descricao, contabil_key_id, fiscal_key_id),
            )
            pid = int(cur.lastrowid or 0)
        return self.get_pair(pid)  # type: ignore[return-value]

    def get_pair(self, pair_id: int) -> dict[str, Any] | None:
        row = self._store.query_one("SELECT * FROM keys_pairs WHERE id = ?", (pair_id,))
        if row is None:
            return None
        d = dict(row)
        d["contabil_key"] = self.get_key(d["contabil_key_id"]) if d["contabil_key_id"] else None
        d["fiscal_key"] = self.get_key(d["fiscal_key_id"]) if d["fiscal_key_id"] else None
        return d

    def pair_columns(self, pair_id: int) -> dict[str, list[str]]:
        """Resolve o par para {contabil: [...], fiscal: [...]}."""
        pair = self.get_pair(pair_id)
        if pair is None:
            raise ValueError(_CHAVE_SUMIU)
        return {
            "contabil": (pair["contabil_key"] or {}).get("columns", []),
            "fiscal": (pair["fiscal_key"] or {}).get("columns", []),
        }

    def list_pairs(self, *, page: int = 1, page_size: int = 100) -> dict[str, Any]:
        total = self._store.query_one("SELECT count(*) c FROM keys_pairs")["c"]  # type: ignore[index]
        offset = (page - 1) * page_size
        rows = self._store.query_all(
            "SELECT id FROM keys_pairs ORDER BY id DESC LIMIT ? OFFSET ?", (page_size, offset)
        )
        usos: dict[int, list[dict[str, Any]]] = {}
        for r in self._store.query_all(_USOS.format(
                regras="k.keys_pair_id IS NOT NULL", atribuicoes="1")):
            usos.setdefault(r["par"], []).append(_uso(r))
        # Sem o par: outra janela o excluiu depois de a lista ser lida.
        data = [{**par, "usos": usos.get(par["id"], [])}
                for r in rows if (par := self.get_pair(int(r["id"])))]
        return {"data": data, "meta": {"total": total, "page": page, "pageSize": page_size}}

    def update_pair(self, pair_id: int, body: dict[str, Any]) -> dict[str, Any] | None:
        # Ler e gravar na mesma transação: outra janela não desfaz a mudança nem exclui no meio.
        with self._store.tx() as con:
            cur = con.execute("SELECT * FROM keys_pairs WHERE id=?", (pair_id,)).fetchone()
            if cur is None:
                return None
            # Só o que muda: um par antigo que já perdeu um lado ainda troca de nome.
            for campo in _LADOS:
                if campo in body and str(body[campo]) != str(cur[campo]):
                    exigir_chave(con, campo, body[campo])
            con.execute(
                "UPDATE keys_pairs SET nome=?, descricao=?, contabil_key_id=?, fiscal_key_id=?, "
                "updated_at=datetime('now') WHERE id=?",
                (body.get("nome", cur["nome"]), body.get("descricao", cur["descricao"]),
                 body.get("contabil_key_id", cur["contabil_key_id"]),
                 body.get("fiscal_key_id", cur["fiscal_key_id"]), pair_id),
            )
        return self.get_pair(pair_id)

    def delete_pair(self, pair_id: int) -> None:
        """Apaga o par e as chaves de cada lado que mais ninguém usa."""
        with self._store.tx() as con:
            par = con.execute(
                "SELECT contabil_key_id, fiscal_key_id FROM keys_pairs WHERE id=?", (pair_id,)
            ).fetchone()
            # Atribuição de um par que já não existe não roda mais: não segura nada.
            usos = [_uso(r) for r in con.execute(_USOS.format(
                regras="k.keys_pair_id=?", atribuicoes="a.keys_pair_id=?"),
                (pair_id, pair_id if par else None))]
            if usos:
                raise KeyInUse(usos)
            con.execute("DELETE FROM keys_pairs WHERE id = ?", (pair_id,))
            for lado in par or ():
                # Fica a que outro par usa, ou que uma regra antiga cita direto.
                con.execute(
                    "DELETE FROM keys_definitions WHERE id = ?1 AND NOT EXISTS "
                    "(SELECT 1 FROM keys_pairs WHERE contabil_key_id=?1 OR fiscal_key_id=?1) "
                    f"AND NOT EXISTS (SELECT 1 FROM {_CITADAS} "
                    "WHERE k.contabil_key_id=?1 OR k.fiscal_key_id=?1)", (lado,))
            limpar(con)


def _nos_dois_lados(colunas: list[str] | None) -> dict[str, list[str]]:
    """A chave não diz o lado: as colunas dela valem onde a regra a puser."""
    return {"a": colunas or [], "b": colunas or []}


def exigir_par(con: sqlite3.Connection, pair_id: object) -> None:
    """Na transação de quem vai citar o par: ele pode ter sido excluído desde a escolha."""
    if not con.execute("SELECT 1 FROM keys_pairs WHERE id=?", (pair_id,)).fetchone():
        raise ValueError(_CHAVE_SUMIU)


def exigir_chave(con: sqlite3.Connection, campo: str, key_id: object) -> None:
    """Na transação de quem vai citar a chave (par ou regra): existe e é do lado em que entra."""
    chave = con.execute("SELECT base_tipo FROM keys_definitions WHERE id=?", (key_id,)).fetchone()
    if chave is None:
        raise ValueError(_CHAVE_SUMIU)
    tipo, lado = _LADOS[campo]
    # Sem diferenciar maiúsculas, como a tela ao oferecer as chaves.
    if str(chave["base_tipo"]).upper() != tipo:
        raise ValueError(f"A chave escolhida no lado {lado} não é uma chave {lado}.")
