"""Colunas que mudaram de nome: a situação de cada uma e a ordem das sugestões, sem banco."""

from __future__ import annotations

import pytest

from altool.domain.nomes_de_coluna import (
    ESCOLHER,
    IGUAL,
    LEMBRADA,
    RECONHECIDA,
    Achado,
    Coluna,
    Nome,
    SemTitulo,
    achar,
    dobrar,
    em_comum,
    ordenar,
    parecidos,
    sem_repetir,
)

BASE = [
    Coluna("n_mero_nf", "Número NF"),
    Coluna("per_odo", "Período"),
    Coluna("valor", "Valor"),
    Coluna("valor_2", "Valor"),
    Coluna("s_rie", "Série"),
]
AQUI = tuple(c.titulo for c in BASE)
LONGE = ("Data", "Conta", "Período")


def test_dobrar() -> None:
    assert dobrar("  Número\n NF ") == dobrar("NumeroNF") == "numeronf"
    assert (dobrar("Valor R$"), dobrar("Valor R%"), dobrar(" - ")) == ("valorr", "valorr%", "")


def test_layouts_parecidos() -> None:
    cinco = ("Nota", "Valor", "Período", "Série", "CFOP")
    assert parecidos(cinco, (" nota", "VALOR", "Período", "Série", "CFOP", "Nova"))
    assert parecidos(cinco, cinco[:4])  # 80% entra
    assert not parecidos(cinco, ("Nota", "Valor", "Periodo", "Serie", "CFOP"))  # acento conta
    assert not parecidos(("", "", ""), ("", "", "", ""))
    assert em_comum(("Valor", "Valor"), ("Valor", "Nota")) == 0.5  # repetido conta uma vez por par


@pytest.mark.parametrize(
    "coluna,titulo,nomes,achado",
    [
        ("valor", "Valor", [], Achado(IGUAL, "valor")),
        ("periodo", "Periodo", [], Achado(RECONHECIDA, "per_odo")),
        ("vl", "valor", [], Achado(ESCOLHER, None, ("valor", "valor_2"))),
        ("col_9", "", [], Achado(ESCOLHER, None)),
        (
            "comp",
            "Competencia",
            [Nome("Período", 1, AQUI)],
            Achado(LEMBRADA, "per_odo"),
        ),
        (
            "comp",
            "Competencia",
            [Nome("Período", 2, LONGE)],
            Achado(RECONHECIDA, "per_odo"),
        ),
        ("comp", "Competencia", [Nome("Periodo", 1, AQUI)], Achado(ESCOLHER, None)),
        # Título repetido: só em layout idêntico, pelo lugar.
        ("vl", "Total", [Nome("Valor", 3, AQUI)], Achado(LEMBRADA, "valor_2")),
        ("vl", "Total", [Nome("Valor", 3, (*AQUI, "Mais uma"))], Achado(ESCOLHER, None)),
        # Dois layouts parecidos: vale o mais parecido; no empate, escolher.
        (
            "c",
            "Comp",
            [Nome("Período", 1, AQUI), Nome("Série", 4, (*AQUI, "Nova"))],
            Achado(LEMBRADA, "per_odo"),
        ),
        (
            "c",
            "Comp",
            [Nome("Período", 1, (*AQUI, "P")), Nome("Série", 4, (*AQUI, "S"))],
            Achado(ESCOLHER, None, ("per_odo", "s_rie")),
        ),
    ],
)
def test_achar(coluna: str, titulo: str, nomes: list[Nome], achado: Achado) -> None:
    assert achar(coluna, titulo, BASE, nomes) == achado


def test_sem_titulo_vale_o_lugar_e_nao_o_nome_interno() -> None:
    """A tabela que começa na coluna B dá outros nomes às colunas sem título."""
    da_coluna_b = [Coluna("nota", "Nota"), Coluna("col_2", ""), Coluna("col_3", "")]
    layout = ("Nota", "", "")
    assert achar("aux", "Aux", da_coluna_b, [Nome("", 2, layout)]) == Achado(LEMBRADA, "col_3")
    assert achar("aux", "Aux", da_coluna_b[:2], [Nome("", 1, layout)]) == Achado(ESCOLHER, None)


SEM = ("Nota", "", "")
OUTRA = ("Loja", "", "")


@pytest.mark.parametrize("lugares,achado", [
    ([SemTitulo(SEM, 1)], Achado(IGUAL, "col_2")),
    ([SemTitulo(SEM, 2)], Achado(RECONHECIDA, "col_3")),
    ([SemTitulo(OUTRA, 2)], Achado(RECONHECIDA, "col_2")),
    # Duas regras da rodada, criadas com bases diferentes, usam a mesma coluna: a pergunta é uma só.
    ([SemTitulo(SEM, 1), SemTitulo(OUTRA, 1)], Achado(RECONHECIDA, "col_2")),
    ([SemTitulo(SEM, 2), SemTitulo(OUTRA, 1)], Achado(ESCOLHER, None, ("col_2", "col_3"))),
])
def test_a_da_regra_sem_titulo_nao_e_aceita_pelo_nome(
    lugares: list[SemTitulo], achado: Achado
) -> None:
    base = [Coluna("nota", "Nota"), Coluna("col_2", ""), Coluna("col_3", "")]
    for na_ordem in (lugares, lugares[::-1]):
        assert achar("col_2", "col_2", base, [], na_ordem) == achado
        # A resposta para estes títulos encerra o assunto, seja qual for.
        for i, nome in ((1, "col_2"), (2, "col_3")):
            assert achar("col_2", "col_2", base, [Nome("", i, SEM)], na_ordem) == Achado(
                LEMBRADA, nome)


def test_entre_dois_layouts_parecidos_vale_o_mais_parecido() -> None:
    quatro, seis = AQUI[:4], (*AQUI, "Nova")  # 80% e 83% em comum com o desta base
    nomes = [Nome("Período", 1, quatro), Nome("Série", 4, seis)]
    for na_ordem in (nomes, nomes[::-1]):
        assert achar("c", "Comp", BASE, na_ordem) == Achado(LEMBRADA, "s_rie")


def test_o_titulo_e_um_nome_de_outro_layout_apontam_colunas_diferentes() -> None:
    nomes = [Nome("Período", 2, LONGE)]
    assert achar("serie", "Serie", BASE, nomes) == Achado(ESCOLHER, None, ("per_odo", "s_rie"))


def test_uma_coluna_nao_ocupa_dois_lugares_da_mesma_chave() -> None:
    reconhecida, igual = Achado(RECONHECIDA, "valor"), Achado(IGUAL, "valor")
    escolher = Achado(ESCOLHER, None, ("valor",))
    assert sem_repetir({"a": reconhecida, "b": reconhecida}, [{"a", "b"}]) == {
        "a": escolher,
        "b": escolher,
    }
    assert sem_repetir({"a": igual, "b": reconhecida}, [{"a", "b"}]) == {"a": igual, "b": escolher}
    assert sem_repetir({"a": igual, "b": reconhecida}, [{"a"}, {"b"}])["b"] == reconhecida


def test_ordem_das_sugestoes() -> None:
    cols = [
        Coluna("b", "Base do ICMS ST"),
        Coluna("v", "Valor do ICMS ST"),
        Coluna("n", "Nota"),
        Coluna("i", "ICMS ST"),
    ]
    assert ordenar("VL_ICMS_ST", cols)[0] == "v"  # abreviação antes de semelhança
    assert ordenar("VL_ICMS_ST", cols, passam={"b", "n"})[:2] == ["b", "n"]
    assert ordenar("VL_ICMS_ST", cols, primeiro=["n"], passam={"b"})[0] == "n"
