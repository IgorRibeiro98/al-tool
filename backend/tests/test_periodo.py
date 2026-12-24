from __future__ import annotations

import pytest

from altool.domain.periodo import normalizar_periodo


@pytest.mark.parametrize("texto,chave", [
    ("12/2025", "2025-12"), ("1/2025", "2025-01"), (" 12-2025 ", "2025-12"), ("2025-12", "2025-12"),
    ("13/2025", None), ("dez/25", None), ("1º tri 2025", None), ("", None), (None, None)])
def test_normalizar(texto, chave) -> None:  # type: ignore[no-untyped-def]
    assert normalizar_periodo(texto) == chave


@pytest.mark.parametrize("texto", ["12/25", "00/2025", "12/2025 a", "12/1899", "2025-12-01", 122025])
def test_na_duvida_nao_e_periodo(texto) -> None:  # type: ignore[no-untyped-def]
    assert normalizar_periodo(texto) is None
