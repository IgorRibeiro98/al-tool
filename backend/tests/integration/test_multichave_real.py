"""O motor nas bases reais: escala, cada linha uma vez, chaves normalizadas e ordem das chaves."""

from __future__ import annotations

import time
from contextlib import contextmanager

import pytest

from altool.engine.conciliacao import KeyDef
from altool.engine.pipeline import CancelamentoConfig, EstornoConfig, run_conciliacao
from altool.engine.sql_chaves import chave_sql
from altool.engine.sql_valores import valor_sql
from altool.metadata.store import MetadataStore
from altool.services import colunas_valor

pytestmark = pytest.mark.integration

VALOR = {"value_col_a": "mont_emmi", "value_col_b": "valor_cont_bil"}


def _colunas(con, tabela: str) -> list[str]:  # type: ignore[no-untyped-def]
    return [d[0] for d in con.execute(f"SELECT * FROM {tabela} LIMIT 0").description]


def test_cada_linha_uma_vez_em_escala(real_con) -> None:  # type: ignore[no-untyped-def]
    n_a = real_con.execute("SELECT count(*) FROM base_a").fetchone()[0]
    n_b = real_con.execute("SELECT count(*) FROM base_b").fetchone()[0]
    t = time.time()
    r = run_conciliacao(
        real_con,
        [KeyDef("CHAVE_1", ["id_origem"], ["id_origem"]),
         KeyDef("CHAVE_2", ["nota_fiscal"], ["nota_fiscal"])],
        cancelamento=CancelamentoConfig(coluna="indicador_de_cancelamento"), **VALOR)
    assert time.time() - t < 30
    assert (n_a, n_b, r.linhas) == (38874, 429261, 468135)
    assert real_con.execute(
        "SELECT count(DISTINCT row_id) FILTER (origem='A'), count(DISTINCT row_id) FILTER (origem='B') "
        "FROM conciliacao_result").fetchone() == (n_a, n_b)
    assert r.canceladas == 1802


def test_ordem_das_chaves_nao_muda_a_base_a(real_con) -> None:  # type: ignore[no-untyped-def]
    """Na Base B, as linhas que sobram de uma nota já conciliada ainda seguem a ordem."""
    nota = KeyDef("N", ["divis_o_aa", "nota_fiscal_aa"], ["divis_o_aa", "nota_fiscal_aa"])
    com_valor = KeyDef("NV", [*nota.cols_a, "mont_emmi"], [*nota.cols_b, "valor_do_icms"],
                       [False, False, True])
    contagens = []
    for keys in ([nota, com_valor], [com_valor, nota]):
        run_conciliacao(real_con, keys, value_col_a="mont_emmi", value_col_b="valor_do_icms", limite=1.0)
        contagens.append(dict(real_con.execute(
            "SELECT grupo, count(*) FROM conciliacao_result WHERE origem='A' GROUP BY 1").fetchall()))
    assert contagens[0] == contagens[1]
    assert contagens[0]["Conciliado"] == 37676


@pytest.mark.parametrize("colunas", [("estorno_c_", "n__doc_"), ("n__doc_", "estorno_c_")])
def test_estorno_sem_par_fica_fora(real_con, colunas) -> None:  # type: ignore[no-untyped-def]
    r = run_conciliacao(real_con, [KeyDef("N", ["nota_fiscal"], ["nota_fiscal"])],
                        estorno=EstornoConfig(*colunas, "mont_emmi"), **VALOR)
    assert (r.estorno_pares, r.estorno_docs) == (0, 20)


def test_chave_com_data_encontra_par(real_con) -> None:  # type: ignore[no-untyped-def]
    run_conciliacao(real_con, [KeyDef("D", ["divis_o", "data_doc_", "nota_fiscal"],
                                      ["divis_o", "emiss_o", "nota_fiscal"])],
                    value_col_a="mont_emmi", value_col_b="valor_do_icms")
    achadas = real_con.execute("SELECT count(*) FROM conciliacao_result "
                               "WHERE origem='A' AND chave_valor IS NOT NULL").fetchone()[0]
    assert achadas >= 37_000


def test_chave_calculada_igual_a_da_planilha(real_con) -> None:  # type: ignore[no-untyped-def]
    """Só as linhas sem nota diferem: a planilha escreve a chave com o pedaço vazio."""
    chave = chave_sql(["per_odo", "divis_o_aa", "nota_fiscal_aa", "valor_do_icms"],
                      valores=[False, False, False, True])
    assert real_con.execute(
        f"SELECT count(*) FILTER (({chave}) IS NOT NULL AND ({chave}) <> chave), "
        f"count(*) FILTER (({chave}) IS NULL AND trim(nota_fiscal_aa) <> '') FROM base_b"
    ).fetchone() == (0, 0)


class _Data:
    """O bastante do DuckDBStore para usar a conexão da sessão."""

    def __init__(self, con) -> None:  # type: ignore[no-untyped-def]
        self._con = con

    @contextmanager
    def use(self):  # type: ignore[no-untyped-def]
        yield self._con


def test_abs_e_inverter_em_escala(real_con) -> None:  # type: ignore[no-untyped-def]
    store, data = MetadataStore(":memory:"), _Data(real_con)
    store.bootstrap()
    real_con.execute("CREATE OR REPLACE TABLE base_1_v1 AS SELECT * FROM base_b ORDER BY rowid")
    with store.tx() as tx:
        tx.execute("INSERT INTO bases (id, tipo, tabela_sqlite) VALUES (1, 'FISCAL', 'base_1_v1')")
        for i, nome in enumerate(_colunas(real_con, "base_b")):
            tx.execute("INSERT INTO base_columns (base_id, col_index, excel_name, sqlite_name) "
                       "VALUES (1, ?, ?, ?)", (i, nome.upper(), nome))
    t = time.time()
    assert "valor_do_icms" in colunas_valor.sugerir(store, data, 1)  # type: ignore[arg-type]
    colunas_valor.definir(store, data, 1, "valor_do_icms")  # type: ignore[arg-type]
    assert time.time() - t < 15
    v = valor_sql('"valor_do_icms"')
    assert real_con.execute(
        f"SELECT count(*) FILTER (abs({v}) IS DISTINCT FROM CAST(abs_valor_do_icms AS DOUBLE)), "
        f"count(*) FILTER (-{v} IS DISTINCT FROM CAST(inverter_valor_do_icms AS DOUBLE)) "
        "FROM base_1_v1").fetchone() == (0, 0)
    real_con.execute("DROP TABLE base_1_v1")
