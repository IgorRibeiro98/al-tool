"""O que mudou, em outra janela, desde que Nova conciliação mostrou as regras e as bases.

    mostrado = {"regras": {"estorno": a regra como veio da lista, ...},
                "bases": [{"id", "nome", "periodo", "leituras"}, ...]}

Só conta o que muda o resultado: trocar o nome não conta. `leituras` falta na base que a tela
mostrava sendo lida: ela já dizia que os dados iam mudar.
"""

from __future__ import annotations

from typing import Any, Mapping

from ..metadata.store import MetadataStore
from .jobs import sendo_lida

# Por regra: o que a pessoa lê, e os campos dela.
_PARTES: dict[str, dict[str, tuple[str, ...]]] = {
    "conciliacao": {
        "as chaves": ("chaves_contabil", "chaves_fiscal", "keys"),
        "o valor comparado": ("coluna_conciliacao_contabil", "coluna_conciliacao_fiscal"),
        "o sinal": ("inverter_sinal_fiscal",),
        "a diferença aceita": ("limite_diferenca_imaterial",)},
    "estorno": {"as colunas": ("coluna_a", "coluna_b", "coluna_soma")},
    "cancelamento": {
        "o que indica a nota cancelada": ("coluna_indicador", "valor_cancelado", "valor_nao_cancelado")},
    "mapeamento": {"os pares de colunas": ("mapeamentos",)},
}
_NOMES = {"conciliacao": "conciliação"}


class TelaAtrasada(ValueError):
    """Uma regra ou uma base não é mais a que a tela mostrou. A mensagem diz o que mudou."""


def conferir(
    store: MetadataStore, mostrado: Mapping[str, Any],
    regras: Mapping[str, dict[str, Any] | None], bases: list[int],
) -> None:
    """`regras` e `bases`: as que a conciliação vai usar, como estão agora."""
    antes = mostrado.get("regras") or {}
    frases = [f for tipo, agora in regras.items() if tipo in antes
              for f in _da_regra(tipo, antes[tipo], agora)]
    frases += [f for b in mostrado.get("bases") or [] if b["id"] in bases for f in _da_base(store, b)]
    if frases:
        raise TelaAtrasada(" ".join([*frases, "Confira e concilie de novo."]))


def _da_regra(tipo: str, antes: dict[str, Any], agora: dict[str, Any] | None) -> list[str]:
    nome = antes.get("nome") or f"Regra {antes.get('id')}"
    feminino = tipo != "mapeamento"
    quem = f'A regra de {_NOMES.get(tipo, tipo)} "{nome}"' if feminino else f'O mapeamento "{nome}"'
    if agora is None:
        return [f"{quem} foi {'excluída' if feminino else 'excluído'} em Regras."]
    if not agora.get("ativa", True):
        return [f"{quem} foi desativada em Regras."]
    mudaram = [parte for parte, campos in _PARTES[tipo].items()
               if any(_valor(antes, c) != _valor(agora, c) for c in campos)]
    if not mudaram:
        return []
    return [f"{quem} mudou em Regras: {' e '.join(filter(None, [', '.join(mudaram[:-1]), mudaram[-1]]))}."]


def _valor(regra: dict[str, Any], campo: str) -> Any:
    # Das chaves, a ordem: o objeto com as colunas de cada uma pode perdê-la no caminho.
    return ([k["key_identifier"] for k in regra.get("keys") or []] if campo == "keys"
            else regra.get(campo))


def _da_base(store: MetadataStore, antes: dict[str, Any]) -> list[str]:
    nome = antes.get("nome") or f"Base {antes['id']}"
    agora = store.query_one("SELECT periodo, leituras FROM bases WHERE id=?", (antes["id"],))
    if agora is None:
        return [f'A base "{nome}" foi excluída.']
    frases = []
    if antes.get("leituras") is not None and antes["leituras"] != agora["leituras"]:
        frases.append(f'A base "{nome}" foi lida de novo.')
    elif antes.get("leituras") is not None and sendo_lida(store, antes["id"]):
        frases.append(f'A base "{nome}" está sendo lida de novo.')  # `leituras` só cresce no fim
    if (antes.get("periodo") or None) != (agora["periodo"] or None):
        frases.append(f'O período da base "{nome}" agora é {agora["periodo"]}.' if agora["periodo"]
                      else f'A base "{nome}" ficou sem período.')
    return frases
