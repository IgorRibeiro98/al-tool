"""Conferência da configuração contra as bases, antes de rodar."""

from __future__ import annotations

from typing import Any, Sequence

from ..domain.avisos import ALERTA, MAX_EXEMPLOS, Aviso, numero
from ..domain.chaves import rotulo_chave

Par = tuple[str, str]


class ColunasAusentes(ValueError):
    """A configuração usa colunas que as bases não têm. `faltas`: uma frase por coluna."""

    def __init__(self, faltas: Sequence[str]) -> None:
        super().__init__("\n".join(faltas))
        self.faltas = list(faltas)


def verificar_colunas(
    fotografia: dict[str, Any], colunas_a: set[str], colunas_b: set[str]
) -> list[str]:
    """O que a configuração usa e a base não tem: chaves, valor, estorno e cancelamento."""
    usos: dict[str, list[tuple[str, str]]] = {"base_a": [], "base_b": []}  # (coluna, para quê)
    for k in fotografia["chaves"]:
        usos["base_a"] += [(c, rotulo_chave(k["id"])) for c in k["a"]]
        usos["base_b"] += [(c, rotulo_chave(k["id"])) for c in k["b"]]
    usos["base_a"].append((fotografia["valor_a"], "valor"))
    usos["base_b"].append((fotografia["valor_b"], "valor"))
    if e := fotografia["estorno"]:
        usos["base_a"] += [(e[c], "estorno") for c in ("col_a", "col_b", "col_soma")]
    if c := fotografia["cancelamento"]:
        usos["base_b"].append((c["coluna"], "cancelamento"))

    faltas = []
    for lado, existentes in (("base_a", colunas_a), ("base_b", colunas_b)):
        ausentes: dict[str, list[str]] = {}
        for coluna, uso in usos[lado]:
            if coluna not in existentes and uso not in ausentes.setdefault(coluna, []):
                ausentes[coluna].append(uso)
        faltas += [f'A coluna "{coluna}" ({", ".join(para)}) não existe na base '
                   f'"{fotografia[lado]["nome"]}".' for coluna, para in ausentes.items()]
    return faltas


def separar_mapeamento(
    pares: Sequence[Par], colunas_a: set[str], colunas_b: set[str]
) -> tuple[list[Par], list[Par]]:
    """(pares que valem para estas bases, pares sem coluna em uma delas)."""
    valem = [p for p in pares if p[0] in colunas_a and p[1] in colunas_b]
    return valem, [p for p in pares if p not in valem]


def aviso_mapeamento(ignorados: Sequence[Par]) -> list[Aviso]:
    if not ignorados:
        return []
    return [Aviso(
        "MAPEAMENTO_PARCIAL", ALERTA,
        f"{numero(len(ignorados))} par(es) do mapeamento não valem para estas bases, porque falta "
        "a coluna em uma delas. No Comparativo, essas colunas saem sem os dados da Base B.",
        len(ignorados), [{"Base A": a, "Base B": b} for a, b in ignorados[:MAX_EXEMPLOS]])]


def aviso_inversao_dupla(fotografia: dict[str, Any]) -> list[Aviso]:
    """A coluna `Inverter` já tem o sinal trocado; com a opção ligada, o sinal volta."""
    if not fotografia["inverter"]:
        return []
    coluna = next((c for c in fotografia["base_b"]["colunas"]
                   if c["nome"] == fotografia["valor_b"]), None)
    if coluna is None or not (coluna.get("derivada") == "INVERTER"
                              or coluna["nome"].startswith("inverter")):
        return []
    return [Aviso(
        "INVERSAO_DUPLA", ALERTA,
        f'A coluna de valor da Base B é "{coluna["titulo"]}", que já tem o sinal trocado, e '
        "Inverter Sinal está ligado: o sinal foi trocado duas vezes. Desligue a opção ou escolha "
        "a coluna original.", 1)]
