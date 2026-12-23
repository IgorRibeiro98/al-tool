"""Estorno: a regra pura e o efeito no resultado."""

from __future__ import annotations

import pytest
from cenario import Cenario

from altool.domain.estorno import ESTORNADO as E
from altool.domain.estorno import SEM_PAR as D
from altool.domain.estorno import LinhaEstorno, marcar_estornos

# (id, estorno_com, documento, centavos)
CASOS = {
    "par": ([(0, "2", "1", 1000), (1, "1", "2", -1000)], {0: E, 1: E}),
    "um para muitos": (
        [(0, "2", "1", 10000), (1, "1", "2", -6000), (2, "1", "2", -4000)], {0: E, 1: E, 2: E}),
    "sem contraparte": ([(0, "777", "1", 10000)], {0: D}),
    "nao zera": ([(0, "2", "1", 1000), (1, "1", "2", -920)], {0: D, 1: D}),
    "so um lado cita": ([(0, None, "1", 1000), (1, "1", "2", -1000)], {0: E, 1: E}),
    "citado que nao zera": ([(0, None, "1", 1000), (1, "1", "2", -920)], {1: D}),
    "texto NULL": ([(0, None, "1", 1000), (1, "NULL", "2", 500)], {}),
    "linha extra": (
        [(0, "2", "1", 10000), (1, "2", "1", 1800), (2, "1", "2", -10000)], {0: E, 1: D, 2: E}),
    "cita a si mesmo": ([(0, "1", "1", 500)], {0: D}),
    "documento com itens": (
        [(0, None, "1", 1000), (1, None, "1", 500), (2, "1", "2", -1500)], {0: E, 1: E, 2: E}),
    "zero nao e documento": ([(0, "0", "1", 1000), (1, "0000", "2", -1000)], {}),
    "zeros a esquerda": ([(0, None, "0001", 1000), (1, "1", "2", -1000)], {0: E, 1: E}),
    "um centavo": ([(0, "2", "1", 1000), (1, "1", "2", -999)], {0: D, 1: D}),
    "linha sem documento": ([(0, None, "1", 1000), (1, "1", None, -1000)], {0: E, 1: E}),
}


@pytest.mark.parametrize("nome", CASOS)
def test_marcar_estornos(nome: str) -> None:
    linhas, esperado = CASOS[nome]
    assert marcar_estornos([LinhaEstorno(*x) for x in linhas]) == esperado


def test_muitas_linhas_e_rapido() -> None:
    n = 60_000
    linhas = [LinhaEstorno(i, str(i ^ 1), str(i), 100 if i % 2 else -100) for i in range(2, n + 2)]
    assert set(marcar_estornos(linhas).values()) == {E}


CAB = ["Nota", "Doc", "Estorno", "Valor"]


def _rodar(tmp_path, linhas: list[list], *, trocar: bool = False, limite_zero: float = 0):  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a = c.base("CONTABIL", [CAB, *linhas])
    b = c.base("FISCAL", [["Nota", "Valor"], [1, 50]])
    cols = ("doc", "estorno") if trocar else ("estorno", "doc")
    job = c.conciliar(a, b, chaves=[(["nota"], ["nota"])], valor=("valor", "valor"), estorno={
        "coluna_a": cols[0], "coluna_b": cols[1], "coluna_soma": "valor", "limite_zero": limite_zero})
    return c, job


@pytest.mark.parametrize("trocar", [False, True])
def test_ordem_das_colunas_nao_importa(tmp_path, trocar: bool) -> None:  # type: ignore[no-untyped-def]
    c, job = _rodar(tmp_path, [
        [1, 11, None, 100], [1, 12, 11, "-100,00"], [1, 13, 99, 7], [1, 14, None, 50]], trocar=trocar)
    assert c.situacao(job)["A"] == [E, E, D, ("01_Conciliado", "Conciliado")]
    assert [x["key_id"] for x in c.linhas(job) if x["origem"] == "A"] == [
        "Estorno c/", "Estorno c/", None, "CHAVE_1"]
    [aviso] = [x for x in c.avisos(job) if x["codigo"] == "ESTORNO_SEM_PAR"]
    assert aviso["quantidade"] == 1
    assert aviso["exemplos"] == [{"documento": "13", "estorno com": "99", "valor": "7,00"}]


def test_limite_antigo_nao_vale_mais(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _rodar(tmp_path, [[1, 11, 12, 10], [1, 12, 11, -9.2]], limite_zero=1)
    assert c.situacao(job)["A"] == [D, D]


def test_valor_ilegivel_nao_entra_na_soma(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c, job = _rodar(tmp_path, [[1, 11, None, 100], [1, 12, 11, -100], [1, 13, 11, "abc"]])
    assert c.situacao(job)["A"] == [E, E, ("04_Não Avaliado", "Valor ilegível")]
