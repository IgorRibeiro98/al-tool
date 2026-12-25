"""Normalização de cada parte da chave, para comparar conteúdo e não a forma de escrever.

`engine.sql_chaves` é a mesma regra em SQL; os testes comparam as duas.
"""

from __future__ import annotations

import re

from .valores import esta_vazio, ler_valor

ESPACOS = r"[ \t\n\r\f\x{00A0}\x{202F}]+"
_HORA = r"([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?Z?)?"
DATA_ISO = r"(\d{4})-(\d{2})-(\d{2})" + _HORA
DATA_BR = r"(0?[1-9]|[12]\d|3[01])[/.](0?[1-9]|1[0-2])[/.](\d{4})" + _HORA

_ESPACOS = re.compile(r"[ \t\n\r\f\u00a0\u202f]+")


def rotulo_chave(key_id: str) -> str:
    """Como o usuário lê a chave: "CHAVE_1" → "Chave_01"."""
    m = re.fullmatch(r"CHAVE_(\d+)", key_id)
    return f"Chave_{int(m[1]):02d}" if m else key_id


def colunas_na_b(de_a: list[str], de_b: list[str] | None) -> list[str]:
    """As colunas de uma chave na Base B: sem as próprias, são as da Base A."""
    return de_b or de_a


def normalizar_parte(texto: object, *, valor: bool = False) -> str | None:
    """Texto comparável, ou None se a parte está vazia (a chave inteira fica sem efeito).

    Só dígitos perde os zeros à esquerda e continua texto: chave de acesso tem 44 dígitos.
    Em coluna de valor, vazio vale zero, como na soma.
    """
    if valor:
        n = 0.0 if esta_vazio(texto) else ler_valor(texto)
        if n is not None:
            s = f"{round(n, 2):.2f}".rstrip("0").rstrip(".").replace(".", ",")
            return "0" if s in ("0", "-0") else s
    s = _ESPACOS.sub(" ", "" if texto is None else str(texto)).strip().upper()
    if s in ("", "NULL"):
        return None
    if s.isascii() and s.isdigit():
        return s.lstrip("0") or "0"
    if re.fullmatch(DATA_ISO, s):
        return s[:10]
    if m := re.fullmatch(DATA_BR, s):
        return f"{m[3]}-{int(m[2]):02d}-{int(m[1]):02d}"
    return s
