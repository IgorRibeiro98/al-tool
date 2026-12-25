"""Que regra usa cada coluna, com que papel, e quem guarda os outros nomes dela."""

from __future__ import annotations

from typing import Any

import pytest
from meses import Meses

from altool.services.conferencia_de_nomes import Uso
from altool.services.nomes_de_coluna import lembrar


@pytest.fixture
def m(tmp_path) -> Meses:  # type: ignore[no-untyped-def]
    return Meses(tmp_path)


def _usos(m: Meses, lado: str, **extra: Any) -> dict[str, Uso]:
    job = m.concil.ler_pedido(m.corpo(m.a2, m.b2, **extra))
    return {u.coluna: u for u in m.concil.nomes.usos(job, lado)}


def test_o_dono_e_quem_guarda_a_coluna(m: Meses) -> None:
    b = _usos(m, "base_b")
    assert {c: (u.papel, u.lugar, u.dono) for c, u in b.items()} == {
        "numeronf": ("chave", "CHAVE_1", ("chave", m.chave_b)),
        "periodo": ("chave", "CHAVE_1", ("chave", m.chave_b)),
        "vl_icms_st": ("valor", None, ("conciliacao", m.regra)),
        "sit_nf": ("cancelamento", None, ("cancelamento", m.cancelamento))}
    assert b["vl_icms_st"].titulo == "VL_ICMS_ST"


def test_a_mesma_coluna_em_dois_papeis_sao_dois_usos(m: Meses) -> None:
    m.marcar_monetaria(m.a1, "valor")
    usos = m.concil.nomes.usos(m.concil.ler_pedido(m.corpo(m.a2, m.b2)), "base_a")
    assert [(u.coluna, u.papel, u.lugar, u.regra) for u in usos] == [
        ("numeronf", "chave", "CHAVE_1", "conciliacao"),
        ("periodo", "chave", "CHAVE_1", "conciliacao"),
        ("valor", "valor", None, "conciliacao"),
        ("estorno_c_", "estorno", "estorno", "estorno"),
        ("numeronf", "estorno", "estorno", "estorno"),
        ("valor", "soma", "estorno", "estorno")]
    assert [u.dinheiro for u in usos] == [False, False, True, False, False, True]
    assert all((u.fonte, u.efeito) == (u.coluna, None) for u in usos)


def test_so_o_estorno_nao_olha_a_fiscal(m: Meses) -> None:
    assert _usos(m, "base_b", etapas=["estorno"]) == {}
    a = _usos(m, "base_a", etapas=["estorno"])
    assert {u.dono for u in a.values()} == {("estorno", m.estorno)}


def test_titulo_sem_a_base_da_regra(m: Meses) -> None:
    m.bases.delete_base(m.b1)
    assert _usos(m, "base_b")["vl_icms_st"].titulo == "vl_icms_st"  # nenhuma base diz o título
    m.mes("FISCAL", Meses.B1, "03/2030")
    assert _usos(m, "base_b")["vl_icms_st"].titulo == "VL_ICMS_ST"


# {}: a Fiscal usa as colunas da Contábil.
@pytest.mark.parametrize("fiscal", [{"CHAVE_1": ["numeronf"]}, {}])
def test_regra_antiga_sem_chave_cadastrada_e_a_dona(m: Meses, fiscal: dict) -> None:
    regra = m.configs.create_conciliacao(
        nome="antiga", base_contabil_id=m.a1, base_fiscal_id=m.b1,
        chaves_contabil={"CHAVE_1": ["numeronf"]}, chaves_fiscal=fiscal,
        coluna_conciliacao_contabil="valor", coluna_conciliacao_fiscal="vl_icms_st")["id"]
    for lado in ("base_a", "base_b"):
        u = _usos(m, lado, configConciliacaoId=regra, etapas=["conciliacao"])["numeronf"]
        assert (u.papel, u.lugar, u.dono) == ("chave", "CHAVE_1", ("conciliacao", regra))


@pytest.mark.parametrize("valor, efeito", [("abs_valor", "ABS"), ("inverter_a_valor", "MESMO")])
def test_da_derivada_se_procura_a_fonte(  # type: ignore[no-untyped-def]
    tmp_path, valor: str, efeito: str,
) -> None:
    m = Meses(tmp_path, valor=(valor, "vl_icms_st"))
    m.marcar_monetaria(m.a1, "valor")
    u = _usos(m, "base_a")[valor]
    assert (u.fonte, u.efeito, u.titulo, u.dinheiro) == ("valor", efeito, "Valor", True)


def test_sem_a_base_da_regra_o_dinheiro_vem_do_nome_lembrado(m: Meses) -> None:
    m.bases.delete_base(m.b1)
    assert not _usos(m, "base_b")["vl_icms_st"].dinheiro
    with m.store.tx() as tx:
        lembrar(tx, [("conciliacao", m.regra)], "b", "vl_icms_st", titulos=Meses.B2,
                titulo="Valor do ICMS ST", nome="valor_do_icms_st", dinheiro=True, visto_em="x")
    assert _usos(m, "base_b")["vl_icms_st"].dinheiro
