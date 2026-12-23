"""O app contra as conciliações reais do contador (fora do Git, em storage/ref/contador)."""

from __future__ import annotations

from pathlib import Path

import pytest

from altool.tools.gabarito import ler_aceitas, rodar_caso

RAIZ = Path(__file__).resolve().parents[3] / "storage" / "ref" / "contador"
CASOS = sorted(p.parent for p in RAIZ.glob("*/caso.toml")) if RAIZ.is_dir() else []

pytestmark = pytest.mark.integration


@pytest.mark.skipif(not CASOS, reason="sem conciliações do contador em storage/ref/contador")
@pytest.mark.parametrize("pasta", CASOS, ids=lambda p: p.name)
def test_app_igual_ao_contador(pasta: Path) -> None:
    comp, aceitas = rodar_caso(pasta), ler_aceitas(pasta)
    abertas = [d for d in comp.divergencias if (d["lado"], d["id"]) not in aceitas]
    assert not abertas, f"{len(abertas)} divergências; rode altool.tools.gabarito para ver"
