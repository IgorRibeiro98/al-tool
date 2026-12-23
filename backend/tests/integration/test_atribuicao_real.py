"""Atribuição em escala real (Razão → Livro por nota_fiscal)."""

from __future__ import annotations

import pytest

from altool.engine.atribuicao import (
    MODE_OVERWRITE,
    AtribKey,
    AtribuicaoConfig,
    atribuir,
)

pytestmark = pytest.mark.integration


def test_atribuicao_real(real_con) -> None:  # type: ignore[no-untyped-def]
    cfg = AtribuicaoConfig(
        keys=[AtribKey("CHAVE_1", ["nota_fiscal"], ["nota_fiscal"])],
        selected_columns=["conta", "texto"],
        mode=MODE_OVERWRITE,
    )
    r = atribuir(real_con, cfg, table_origem="base_a", table_destino="base_b")

    assert r.linhas == 42718
    assert r.por_chave == {"CHAVE_1": 42718}
    assert (r.ambiguas, r.origem_vazia) == ({}, {})
    # toda linha resolvida pela CHAVE_1, com valor copiado e nunca o texto 'NULL'.
    assert real_con.execute(
        "SELECT count(DISTINCT matched_key), count(*) FILTER (conta IS NULL OR conta = 'NULL') "
        "FROM atribuicao_result"
    ).fetchone() == (1, 0)


def test_origem_repetida_nao_adivinha(real_con) -> None:  # type: ignore[no-untyped-def]
    """Livro → Razão: a nota tem várias linhas no Livro, com valores diferentes."""
    r = atribuir(
        real_con,
        AtribuicaoConfig([AtribKey("CHAVE_1", ["nota_fiscal"], ["nota_fiscal"])], ["valor_do_icms"]),
        table_origem="base_b", table_destino="base_a",
    )
    assert r.ambiguas["valor_do_icms"] > 0
    assert real_con.execute(
        "SELECT count(*) FROM atribuicao_result WHERE valor_do_icms IS NULL"
    ).fetchone()[0] == r.ambiguas["valor_do_icms"] + r.origem_vazia.get("valor_do_icms", 0)
