"""Pipeline encadeado Estorno(A) → Cancelamento(B) → Conciliação(A×B) — fixture sintética."""

from __future__ import annotations

import duckdb

from altool.domain.constants import (
    GROUP_ESTORNO,
    STATUS_CONCILIADO,
    STATUS_FOUND_DIFF,
    STATUS_NAO_AVALIADO,
)
from altool.engine.conciliacao import KeyDef
from altool.engine.pipeline import (
    CancelamentoConfig,
    EstornoConfig,
    GROUP_DOC_ESTORNADOS,
    estorno_marks,
    run_conciliacao,
)


def _con():  # type: ignore[no-untyped-def]
    con = duckdb.connect()
    con.execute("CREATE TABLE base_a(chave VARCHAR, doc VARCHAR, ref VARCHAR, valor VARCHAR)")
    con.execute("CREATE TABLE base_b(chave VARCHAR, indicador VARCHAR, valor VARCHAR)")
    con.executemany(
        "INSERT INTO base_a VALUES (?,?,?,?)",
        [
            ("K1", "D1", "", "1000"),   # rowid 0 — original
            ("K1", "", "D1", "-1000"),  # rowid 1 — estorno de D1 (pareia com o de cima)
            ("K2", "", "", "500"),      # rowid 2 — vai p/ conciliação
            ("K3", "", "", "1000"),     # rowid 3 — vai p/ conciliação
        ],
    )
    con.executemany(
        "INSERT INTO base_b VALUES (?,?,?)",
        [
            ("K2", "N", "500"),   # concilia com K2
            ("K4", "S", "999"),   # CANCELADA → excluída
            ("K3", "N", "1500"),  # K3: A=1000, B=1500 → Base B maior
        ],
    )
    return con


KEYS = [KeyDef("CHAVE_1", ["chave"], ["chave"])]
VALOR = {"value_col_a": "valor", "value_col_b": "valor"}


def test_pipeline_completo() -> None:
    con = _con()
    r = run_conciliacao(
        con, KEYS, **VALOR, estorno=EstornoConfig(col_a="doc", col_b="ref", col_soma="valor"),
        cancelamento=CancelamentoConfig(coluna="indicador", valor_cancelado="S"),
    )
    assert (r.linhas, r.estorno_pares, r.estorno_docs, r.canceladas) == (7, 2, 0, 1)
    assert con.execute(
        "SELECT origem, status, grupo FROM conciliacao_result ORDER BY origem, row_id"
    ).fetchall() == [
        ("A", STATUS_CONCILIADO, GROUP_ESTORNO), ("A", STATUS_CONCILIADO, GROUP_ESTORNO),
        ("A", STATUS_CONCILIADO, "Conciliado"),
        ("A", STATUS_FOUND_DIFF, "Encontrado com diferença, BASE B MAIOR"),
        ("B", STATUS_CONCILIADO, "Conciliado"), ("B", STATUS_NAO_AVALIADO, "NF Cancelada"),
        ("B", STATUS_FOUND_DIFF, "Encontrado com diferença, BASE B MAIOR"),
    ]


def test_estorno_documentos_nao_pareados() -> None:
    # Mesma chave nos dois lados, mas somas não anulam → ambos viram Documentos estornados.
    marks = estorno_marks(
        rows=[
            (0, "D1", "", "1000"),
            (1, "", "D1", "-700"),  # não anula 1000
        ],
        cfg=EstornoConfig(col_a="doc", col_b="ref", col_soma="valor"),
    )
    assert marks[0] == (STATUS_NAO_AVALIADO, GROUP_DOC_ESTORNADOS)
    assert marks[1] == (STATUS_NAO_AVALIADO, GROUP_DOC_ESTORNADOS)


def test_estorno_com_limite_zero() -> None:
    # limite_zero tolera pequena diferença: 1000 e -1000.4 anulam se limite_zero>=0.4.
    marks = estorno_marks(
        rows=[(0, "D1", "", "1000"), (1, "", "D1", "-1000.4")],
        cfg=EstornoConfig(col_a="doc", col_b="ref", col_soma="valor", limite_zero=0.5),
    )
    assert marks[0] == (STATUS_CONCILIADO, GROUP_ESTORNO)
    assert marks[1] == (STATUS_CONCILIADO, GROUP_ESTORNO)


def test_sem_config_opcional_roda_so_conciliacao() -> None:
    r = run_conciliacao(_con(), KEYS, **VALOR)
    assert (r.linhas, r.estorno_pares, r.canceladas) == (7, 0, 0)
