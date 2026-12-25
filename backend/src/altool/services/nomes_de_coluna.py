"""Os outros nomes das colunas, guardados com quem é dono da coluna: a chave ou a regra.

Cada nome vale no layout (os títulos da planilha) em que foi confirmado. Quem decide o que usar,
com eles, é `domain.nomes_de_coluna`.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from ..domain.nomes_de_coluna import Coluna, Nome
from ..metadata.store import MetadataStore
from . import titulos as titulos_das_colunas
from .colunas_valor import origens_possiveis

Dono = tuple[str, int]  # ("chave", 3): 'chave', 'conciliacao', 'estorno' ou 'cancelamento'

_TABELAS = {"chave": "keys_definitions", "conciliacao": "configs_conciliacao",
            "estorno": "configs_estorno", "cancelamento": "configs_cancelamento"}
# Na mesma coluna, é o título que distingue um nome de outro; sem título, o lugar na planilha.
_ROTULO = "CASE WHEN titulo = '' THEN posicao ELSE titulo END"


def colunas_da_planilha(store: MetadataStore, base_id: int) -> list[Coluna]:
    """As da base que vieram do arquivo."""
    return da_planilha(store.query_all(
        "SELECT * FROM base_columns WHERE base_id=? ORDER BY col_index", (base_id,)))


def da_planilha(linhas: Iterable[sqlite3.Row]) -> list[Coluna]:
    """Das `linhas` de `base_columns` de uma base, as que não foi o app que criou."""
    return [Coluna(str(c["sqlite_name"]), str(c["excel_name"] or "").strip())
            for c in linhas if not titulos_das_colunas.criada_pelo_app(c)]


def lembrar(
    tx: sqlite3.Connection, donos: Iterable[Dono], lado: str, coluna: str, *,
    titulos: Sequence[str], titulo: str, posicao: int, nome: str, dinheiro: bool, visto_em: str,
) -> None:
    """Guarda, para cada dono, o nome confirmado. No mesmo layout, troca o que estava.

    `coluna` é o nome que está na regra; de uma derivada, o da origem. `titulos` é o layout, e
    `posicao`, o lugar da confirmada nele.
    """
    layout = (lado, json.dumps(list(titulos), ensure_ascii=False))
    tx.execute("INSERT OR IGNORE INTO layouts (lado, titulos) VALUES (?,?)", layout)
    layout_id = tx.execute(
        "SELECT id FROM layouts WHERE lado=? AND titulos=?", layout).fetchone()[0]
    tx.executemany(
        "INSERT INTO nomes_de_coluna (dono, dono_id, lado, coluna, layout_id, titulo, "
        "posicao, nome, dinheiro, visto_em) VALUES (?,?,?,?,?,?,?,?,?,?) "
        "ON CONFLICT (dono, dono_id, lado, coluna, layout_id) DO UPDATE SET "
        "titulo=excluded.titulo, posicao=excluded.posicao, nome=excluded.nome, "
        "dinheiro=excluded.dinheiro, visto_em=excluded.visto_em, created_at=datetime('now')",
        [(dono, dono_id, lado, coluna, layout_id, titulo, posicao, nome, int(dinheiro), visto_em)
         for dono, dono_id in donos])


def lembrados(store: MetadataStore, donos: Iterable[Dono], lado: str) -> dict[str, list[Nome]]:
    """{coluna da regra: os nomes que os `donos` guardam para ela naquele lado}."""
    achados: dict[str, dict[Nome, None]] = {}  # dict: sem repetir, e na ordem em que vieram
    for dono, dono_id in donos:
        for r in store.query_all(
                "SELECT n.*, l.titulos FROM nomes_de_coluna n JOIN layouts l ON l.id = n.layout_id "
                "WHERE n.dono=? AND n.dono_id=? AND n.lado=? ORDER BY n.id", (dono, dono_id, lado)):
            achado = Nome(r["titulo"], r["posicao"], tuple(json.loads(r["titulos"])),
                          bool(r["dinheiro"]))
            achados.setdefault(r["coluna"], {})[achado] = None
    return {coluna: list(nomes) for coluna, nomes in achados.items()}


def esquecer(store: MetadataStore, nome_id: int) -> bool:
    """Apaga o nome em todos os donos e layouts. False se ele já não existe."""
    with store.tx() as tx:
        r = tx.execute(
            f"SELECT lado, coluna, {_ROTULO} rotulo, titulo FROM nomes_de_coluna WHERE id=?",
            (nome_id,)).fetchone()
        if r is None:
            return False
        tx.execute(
            f"DELETE FROM nomes_de_coluna WHERE lado=? AND coluna=? AND {_ROTULO} = ? "
            "AND (titulo = '') = ?", (r["lado"], r["coluna"], r["rotulo"], r["titulo"] == ""))
        limpar(tx)
    return True


def manter(tx: sqlite3.Connection, dono: Dono, usadas: Mapping[str, Iterable[str]]) -> None:
    """Depois de editar: saem os nomes de colunas que o dono não usa mais.

    `usadas` são as colunas de cada lado, como estão na regra ou na chave.
    """
    origens = {lado: {o for c in colunas if c for o in origens_possiveis(c)}
               for lado, colunas in usadas.items()}
    saem = [(r["id"],) for r in tx.execute(
        "SELECT id, lado, coluna FROM nomes_de_coluna WHERE dono=? AND dono_id=?", dono)
        if r["coluna"] not in origens.get(r["lado"], ())]
    tx.executemany("DELETE FROM nomes_de_coluna WHERE id=?", saem)
    limpar(tx)


def limpar(tx: sqlite3.Connection) -> None:
    """Saem os nomes de dono que não existe mais, e os layouts que ficaram sem nome."""
    for dono, tabela in _TABELAS.items():
        tx.execute(f"DELETE FROM nomes_de_coluna WHERE dono=? AND dono_id NOT IN "
                   f"(SELECT id FROM {tabela})", (dono,))
    tx.execute("DELETE FROM layouts WHERE id NOT IN (SELECT layout_id FROM nomes_de_coluna)")


def outros_nomes(
    store: MetadataStore, dono: Dono, usadas: Mapping[str, Iterable[str]]
) -> list[dict[str, Any]]:
    """Os nomes que o dono guarda, um por (lado, coluna, título), para a tela.

    `coluna` é a que a regra usa, mesmo que o nome esteja guardado na origem dela.
    """
    with store.tx():  # uma versão só entre as consultas
        linhas = store.query_all(
            f"SELECT *, {_ROTULO} rotulo FROM nomes_de_coluna WHERE dono=? AND dono_id=? "
            "ORDER BY created_at, id", dono)
        # A confirmação mais recente de cada nome fica por último, e é a que vale.
        recentes = {(r["lado"], r["coluna"], r["titulo"] == "", r["rotulo"]): r for r in linhas}
        colunas = {lado: [c for c in usadas[lado] if c] for lado in usadas}
        saida = []
        for (lado, coluna, sem_titulo, rotulo), r in sorted(recentes.items()):
            no_lado = colunas.get(lado, [])
            na_regra = coluna if coluna in no_lado else next(
                (c for c in no_lado if coluna in origens_possiveis(c)), coluna)
            outros = store.query_all(
                "SELECT DISTINCT dono, dono_id FROM nomes_de_coluna WHERE lado=? AND coluna=? "
                f"AND (titulo = '') = ? AND {_ROTULO} = ? AND NOT (dono=? AND dono_id=?)",
                (lado, coluna, sem_titulo, rotulo, *dono))
            saida.append({
                "id": r["id"], "lado": lado, "coluna": na_regra, "titulo": r["titulo"],
                "vistoEm": r["visto_em"],
                "tambemEm": sorted((_nome_do_dono(store, (o["dono"], o["dono_id"]))
                                    for o in outros), key=str.casefold)})
    return saida


def _nome_do_dono(store: MetadataStore, dono: Dono) -> str:
    tipo, dono_id = dono
    row = store.query_one(f"SELECT nome FROM {_TABELAS[tipo]} WHERE id=?", (dono_id,))
    sem_nome = "Chave" if tipo == "chave" else "Regra"
    return str((row and row["nome"]) or f"{sem_nome} #{dono_id}")
