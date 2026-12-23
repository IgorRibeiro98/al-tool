"""Regras puras de atribuição (cópia de colunas entre bases por chave).

`engine.atribuicao` tem as mesmas regras em SQL.
"""

from __future__ import annotations


def normalize_import_value(val: object) -> str | None:
    """Valor a copiar da origem, sem espaços nas pontas; None se não há valor.

    Zero é um valor. Só a ausência dele não é copiada.
    """
    s = "" if val is None else str(val).strip()
    return None if s == "" or s.lower() == "null" else s


def is_empty_value(val: object) -> bool:
    """A célula do destino conta como vazia no modo "somente vazios"? Zero conta (regra da v1)."""
    return normalize_import_value(val) in (None, "0", "0.00")
