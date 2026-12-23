"""Leitura de valor em dinheiro a partir do texto da planilha.

Três resultados: número, vazio (vale zero) e ilegível (não concilia). `engine.sql_valores` é a
mesma regra em SQL; os padrões ficam aqui para as duas não divergirem, e os testes comparam.
"""

from __future__ import annotations

import re

# Sem diferença entre maiúsculas; os padrões valem em Python e no DuckDB (RE2).
SUJEIRA = r"R\$|[ \t\n\r\f\x{00A0}\x{202F}]"
NEGATIVO = r"-.+|.+-|\(.+\)"  # -45  45-  (45)
SINAL = r"^[-+](.+)$|^(.+)-$|^\((.+)\)$"
VAZIOS = ("", "-", "NULL")  # "-" é o zero do formato contábil do Excel

MILHAR_US = r"\d{1,3}(,\d{3})+\.\d+"  # 1,234.56
MILHAR_BR = r"\d{1,3}(\.\d{3})+,\d+|\d{1,3}(\.\d{3}){2,}"  # 1.234,56  1.234.567
MILHAR_BR_CURTO = r"\d{1,3}(\.\d{3})+(,\d+)?"  # também 1.234, quando a coluna usa milhar
VIRGULA_DECIMAL = r"\d*,\d+|\d+,"  # 1234,56  ,03
PONTO_DECIMAL = r"\d+(\.\d*)?(E[-+]?\d+)?|\.\d+"  # 1234.56  1.5E-2


def _py(padrao: str) -> re.Pattern[str]:
    return re.compile(re.sub(r"\\x\{([0-9A-F]{4})\}", r"\\u\1", padrao))


_SUJEIRA, _NEGATIVO, _SINAL = _py(SUJEIRA), _py(NEGATIVO), _py(SINAL)


def _limpar(texto: object) -> str:
    return "" if texto is None else _SUJEIRA.sub("", str(texto).upper())


def esta_vazio(texto: object) -> bool:
    return _limpar(texto) in VAZIOS


def ler_valor(texto: object, *, ponto_milhar: bool = False) -> float | None:
    """Número do texto, ou None se vazio ou ilegível (`esta_vazio` separa os dois).

    `ponto_milhar`: na coluna, "1.234" é mil duzentos e trinta e quatro, não 1,234.
    """
    t = _limpar(texto)
    if t in VAZIOS:
        return None
    sinal = -1.0 if _NEGATIVO.fullmatch(t) else 1.0
    d = _SINAL.sub(lambda m: m[1] or m[2] or m[3], t)
    if re.fullmatch(MILHAR_US, d):
        d = d.replace(",", "")
    elif re.fullmatch(MILHAR_BR_CURTO if ponto_milhar else MILHAR_BR, d):
        d = d.replace(".", "").replace(",", ".")
    elif re.fullmatch(VIRGULA_DECIMAL, d):
        d = d.replace(",", ".")
    elif not re.fullmatch(PONTO_DECIMAL, d):
        return None
    return sinal * float(d)
