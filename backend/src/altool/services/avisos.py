"""AvisosService — grava e lista os avisos de uma base, conciliação ou atribuição.

Os exemplos têm dados do cliente: ficam só no SQLite local, nunca em log.
"""

from __future__ import annotations

import json
from typing import Any, Sequence

from ..domain.avisos import MAX_EXEMPLOS, SEVERIDADES, Aviso
from ..metadata.store import MetadataStore

ESCOPOS = ("base", "conciliacao", "atribuicao")


class AvisosService:
    def __init__(self, store: MetadataStore) -> None:
        self._store = store

    def registrar(self, escopo: str, escopo_id: int, avisos: Sequence[Aviso]) -> None:
        """Substitui os avisos do dono: processar de novo não acumula."""
        if escopo not in ESCOPOS:
            raise ValueError(f"escopo inválido: {escopo}")
        with self._store.tx() as con:
            con.execute("DELETE FROM avisos WHERE escopo=? AND escopo_id=?", (escopo, escopo_id))
            con.executemany(
                "INSERT INTO avisos (escopo, escopo_id, codigo, severidade, mensagem, quantidade, "
                "exemplos) VALUES (?,?,?,?,?,?,?)",
                [
                    (escopo, escopo_id, a.codigo, a.severidade, a.mensagem, a.quantidade,
                     json.dumps(a.exemplos[:MAX_EXEMPLOS], ensure_ascii=False, default=str))
                    for a in avisos
                ],
            )

    def listar(self, escopo: str, escopo_id: int) -> list[dict[str, Any]]:
        """Do mais grave ao informativo; na mesma gravidade, na ordem de registro."""
        rows = self._store.query_all(
            "SELECT id, codigo, severidade, mensagem, quantidade, exemplos FROM avisos "
            "WHERE escopo=? AND escopo_id=? ORDER BY id", (escopo, escopo_id),
        )
        avisos = [{**dict(r), "exemplos": json.loads(r["exemplos"] or "[]")} for r in rows]
        return sorted(avisos, key=lambda a: SEVERIDADES.index(a["severidade"]))

    def apagar(self, escopo: str, escopo_id: int) -> None:
        with self._store.tx() as con:
            con.execute("DELETE FROM avisos WHERE escopo=? AND escopo_id=?", (escopo, escopo_id))
