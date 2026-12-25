"""O que falta conciliar, por período. Só a regra; quem lê o cadastro é o ConciliacaoService."""

from __future__ import annotations

from typing import Any, Sequence

from ..domain.periodo import normalizar_periodo

_LADOS = {"CONTABIL": "a", "FISCAL": "b"}


def _nos_dois_lados(rodadas: Sequence[dict[str, Any]]) -> set[str]:
    """Os períodos que alguma rodada tem na Base A e na Base B ao mesmo tempo."""
    achados: set[str] = set()
    for rodada in rodadas:
        a, b = ({normalizar_periodo(p) for p in rodada[x]} for x in "ab")
        achados |= {p for p in a & b if p}
    return achados


def o_que_falta(
    bases: Sequence[dict[str, Any]], concluidas: Sequence[dict[str, Any]], limite: int = 3,
    *, em_andamento: Sequence[dict[str, Any]] = (),
) -> list[dict[str, Any]]:
    """Os períodos mais novos que o último conciliado, do mais novo ao mais antigo.

    Base com `pronta` falso (nunca lida, ou a leitura falhou) não entra na resposta. Lado que só
    tem bases assim tira o período: pedir para importar de novo um arquivo que já está lá
    enganaria, e o problema já aparece em Bases.
    """
    conciliados = _nos_dois_lados(concluidas)
    ultimo = max(conciliados, default="")
    rodando = _nos_dois_lados(em_andamento)
    periodos: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for base in sorted(bases, key=lambda b: b["id"]):
        chave, lado = normalizar_periodo(base["periodo"]), _LADOS.get(base["tipo"])
        if chave and lado and chave > ultimo and chave not in rodando:
            periodos.setdefault(chave, {"a": [], "b": []})[lado].append(base)

    saida = []
    for chave in sorted(periodos, reverse=True):
        lados = periodos[chave]
        prontas = {x: [{k: b[k] for k in ("id", "nome", "linhas")}
                       for b in lados[x] if b.get("pronta", True)] for x in "ab"}
        if not any(lados[x] and not prontas[x] for x in "ab"):
            saida.append({"periodo": chave, **prontas})
    return saida[:max(limite, 0)]
