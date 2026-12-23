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


def test_sem_config_opcional_roda_so_conciliacao() -> None:
    r = run_conciliacao(_con(), KEYS, **VALOR)
    assert (r.linhas, r.estorno_pares, r.canceladas) == (7, 0, 0)


# ------------------------------------------------------------------ cancelamento
def _canceladas(indicadores: list, cancelado: str = "S", nao_cancelado: str = "N"):  # type: ignore[no-untyped-def]
    con = duckdb.connect()
    con.execute("CREATE TABLE base_a(chave VARCHAR, valor VARCHAR)")
    con.execute("CREATE TABLE base_b(chave VARCHAR, indicador VARCHAR, valor VARCHAR)")
    con.executemany("INSERT INTO base_b VALUES ('K', ?, '1')", [(x,) for x in indicadores])
    r = run_conciliacao(con, KEYS, **VALOR,
                        cancelamento=CancelamentoConfig("indicador", cancelado, nao_cancelado))
    linhas = [x[0] for x in con.execute(
        "SELECT row_id FROM conciliacao_result WHERE grupo = 'NF Cancelada' ORDER BY 1").fetchall()]
    return linhas, {a.codigo: a for a in r.avisos}


def test_variacoes_de_cancelado() -> None:
    linhas, avisos = _canceladas(["S", "s", " S ", "S       ", "SIM", "N", "n       ", "", None], "S, Sim")
    assert linhas == [0, 1, 2, 3, 4]
    assert "INDICADOR_DESCONHECIDO" not in avisos and "NENHUMA_CANCELADA" not in avisos


def test_valor_com_aspas() -> None:
    assert _canceladas(["S'", "S"], "S'")[0] == [0]


def test_indicador_numerico_e_logico() -> None:
    assert _canceladas(["1", "0"], "1", "0")[0] == [0]
    assert _canceladas(["TRUE", "FALSE"], "true", "false")[0] == [0]


def test_indicador_desconhecido_avisa_e_continua() -> None:
    linhas, avisos = _canceladas(["X", "X", "Z", "N", ""])
    assert linhas == []
    a = avisos["INDICADOR_DESCONHECIDO"]
    assert (a.severidade, a.quantidade) == ("alerta", 3)
    assert a.exemplos == [{"valor": "X", "linhas": 2}, {"valor": "Z", "linhas": 1}]
    assert avisos["NENHUMA_CANCELADA"].severidade == "info"


def test_sem_regra_de_cancelamento_avisa() -> None:
    assert "SEM_CANCELAMENTO" in {a.codigo for a in run_conciliacao(_con(), KEYS, **VALOR).avisos}
