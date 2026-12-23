"""Aviso de qualidade: o que o app descartou, zerou ou não entendeu, dito ao usuário."""

from __future__ import annotations

from dataclasses import dataclass, field

ERRO = "erro"  # linhas ficaram fora da conciliação
ALERTA = "alerta"  # o resultado pode estar errado; vale conferir
INFO = "info"  # o app fez algo que o usuário deve saber
SEVERIDADES = (ERRO, ALERTA, INFO)

MAX_EXEMPLOS = 20


@dataclass(frozen=True)
class Aviso:
    codigo: str
    severidade: str
    mensagem: str
    quantidade: int
    exemplos: list[dict[str, object]] = field(default_factory=list)


def reais(v: float) -> str:
    """1234.5 → "1.234,50"."""
    return f"{v:,.2f}".translate(str.maketrans(",.", ".,"))


def numero(n: int) -> str:
    """Quantidade com ponto de milhar, para as mensagens."""
    return f"{n:,}".replace(",", ".")
