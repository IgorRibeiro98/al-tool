"""Período de uma base: texto livre na importação, comparado como mês e ano."""

from __future__ import annotations

import re

_ANO = r"((?:19|20)[0-9]{2})"
_MES_ANO = re.compile(rf"([0-9]{{1,2}})[/-]{_ANO}")
_ANO_MES = re.compile(rf"{_ANO}[/-]([0-9]{{1,2}})")


def normalizar_periodo(texto: str | None) -> str | None:
    """"12/2025", "12-2025" e "2025-12" → "2025-12". O que não for mês e ano → None.

    Ano com dois dígitos não é adivinhado.
    """
    if not isinstance(texto, str):
        return None
    limpo = texto.strip()
    if achado := _MES_ANO.fullmatch(limpo):
        mes, ano = achado.groups()
    elif achado := _ANO_MES.fullmatch(limpo):
        ano, mes = achado.groups()
    else:
        return None
    return f"{ano}-{int(mes):02d}" if 1 <= int(mes) <= 12 else None
