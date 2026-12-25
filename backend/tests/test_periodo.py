from __future__ import annotations

import pytest

from altool.domain.periodo import normalizar_periodo, sem_o_periodo


@pytest.mark.parametrize("texto,chave", [
    ("12/2025", "2025-12"), ("1/2025", "2025-01"), (" 12-2025 ", "2025-12"), ("2025-12", "2025-12"),
    ("13/2025", None), ("dez/25", None), ("1º tri 2025", None), ("", None), (None, None)])
def test_normalizar(texto, chave) -> None:  # type: ignore[no-untyped-def]
    assert normalizar_periodo(texto) == chave


@pytest.mark.parametrize("texto", ["12/25", "00/2025", "12/2025 a", "12/1899", "2025-12-01", 122025])
def test_na_duvida_nao_e_periodo(texto) -> None:  # type: ignore[no-untyped-def]
    assert normalizar_periodo(texto) is None


@pytest.mark.parametrize("nome, periodo, fica", [
    ("Livro_Entradas_122025", "12/2025", "Livro_Entradas_"),
    ("Livro_Entradas_012026", "2026-01", "Livro_Entradas_"),
    ("012_Livro_2025_01", "1/2025", "012_Livro_"),
    ("202512 Razão", "12/2025", "Razão"), ("Razão (12.2025) filial", "12/2025", "Razão ( ) filial"),
    ("Razão 1/2025", "01/2025", "Razão"), ("Razão 2025-1", "01/2025", "Razão"),
    ("Razão 12 2025", "12/2025", "Razão"), ("12-2025", "12/2025", ""),
    ("12-2025 e 12/2025", "12/2025", "e"),
    ("Razão 223 12-2025", "12/2025", "Razão 223"),
])
def test_tira_do_nome_o_periodo_da_propria_base(nome: str, periodo: str, fica: str) -> None:
    assert sem_o_periodo(nome, periodo).strip() == fica


@pytest.mark.parametrize("nome, periodo", [
    ("Razão 112025", "01/2025"), ("Razão 4122025", "12/2025"), ("Razão 10122025", "12/2025"),
    ("Razão 20251205", "12/2025"), ("Razão 2025012", "01/2025"),
    ("Razão 12025", "01/2025"), ("Razão 20251", "01/2025"),  # colado, só com dois dígitos no mês
    ("Razão 11-2025", "01/2025"), ("Razão 2025-12", "01/2025"),
    ("Razão 05-12-2025", "12/2025"), ("Razão 5/12/2025", "12/2025"), ("Razão 2025_12_05", "12/2025"),
    ("Razão 11-2025", "12/2025"), ("Razão 12-2024", "12/2025"),  # de outro período
    ("Razão 12-25", "12/2025"), ("Razão 1225", "12/2025"),
    ("Razão 12-25", "12/25"), ("Razão 12-2025", "4º trimestre"),
    ("Razão 12-2025", ""), ("Razão 12-2025", None),
])
def test_na_duvida_o_nome_fica_inteiro(nome: str, periodo: str | None) -> None:
    assert sem_o_periodo(nome, periodo) == nome
