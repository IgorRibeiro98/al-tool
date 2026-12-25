"""Conferência da configuração contra as bases, antes de rodar."""

from __future__ import annotations

import re
from collections import Counter
from typing import Any, Mapping, Sequence, TypedDict

from ..domain.avisos import ALERTA, MAX_EXEMPLOS, Aviso, numero
from ..domain.chaves import rotulo_chave

Par = tuple[str, str]


class Falta(TypedDict):
    """Uma coluna que uma base não tem. A tela se guia por `baseId` e `regras`; o resto é para ler."""

    lado: str  # "a" ou "b"
    coluna: str  # o título na planilha
    base: str
    baseId: int
    regras: list[str]  # as que usam a coluna, na ordem de `REGRAS`
    mensagem: str


REGRAS = ("conciliacao", "estorno", "cancelamento")


class ColunasAusentes(ValueError):
    """A configuração usa colunas que as bases não têm."""

    def __init__(self, faltas: Sequence[Falta]) -> None:
        super().__init__("\n".join(f["mensagem"] for f in faltas))
        self.faltas = list(faltas)


def _usos(fotografia: dict[str, Any], lado: str) -> list[tuple[str, str, str]]:
    """[(coluna, para quê, regra)] que a configuração usa em um lado."""
    letra = lado[-1]
    chaves = fotografia["chaves"]
    usos = [(c, rotulo_chave(k["id"]), "conciliacao") for k in chaves for c in k[letra]]
    if valor := fotografia[f"valor_{letra}"]:
        # Sem chaves não há conciliação, e o valor é o do estorno.
        usos.append((valor, "valor", "conciliacao" if chaves else "estorno"))
    if (e := fotografia["estorno"]) and letra == "a":
        usos += [(e[c], "estorno", "estorno") for c in ("col_a", "col_b", "col_soma")]
    if (c := fotografia["cancelamento"]) and letra == "b":
        usos.append((c["coluna"], "cancelamento", "cancelamento"))
    return usos


def _ausentes(
    fotografia: dict[str, Any], lado: str, existentes: set[str]
) -> dict[str, list[tuple[str, str]]]:
    """{coluna que a base não tem: [(para quê, regra)]}."""
    ausentes: dict[str, list[tuple[str, str]]] = {}
    for coluna, uso, regra in _usos(fotografia, lado):
        if coluna not in existentes:
            ausentes.setdefault(coluna, []).append((uso, regra))
    return ausentes


def _para(usos: Sequence[tuple[str, str]]) -> str:
    return ", ".join(dict.fromkeys(uso for uso, _ in usos))


def _frase(coluna: str, usos: Sequence[tuple[str, str]], base: str) -> str:
    return f'A coluna "{coluna}" ({_para(usos)}) não existe na base "{base}".'


def _falta_conferir(coluna: str, usos: Sequence[tuple[str, str]], base: str) -> str:
    return (f'Falta conferir, em Nova conciliação, qual coluna da base "{base}" é a "{coluna}" '
            f"da regra ({_para(usos)}).")


def faltas_da_base(
    fotografia: dict[str, Any], lado: str, base_id: int, base: str, existentes: set[str],
    titulos: Mapping[str, str], sem_titulo: Mapping[str, str] = {},
) -> list[Falta]:
    """`base` é como a tela chama a base; `titulos`, {coluna: título na planilha}.

    `sem_titulo`, {coluna: como se diz}: a base pode ter uma com o mesmo nome, e não se sabe se é ela.
    """
    faltas: list[Falta] = []
    for coluna, usos in _ausentes(fotografia, lado, existentes).items():
        titulo = sem_titulo.get(coluna) or titulos.get(coluna) or coluna
        frase = _falta_conferir if coluna in sem_titulo else _frase
        faltas.append({
            "lado": lado[-1], "coluna": titulo, "base": base, "baseId": base_id,
            "regras": sorted({regra for _, regra in usos}, key=REGRAS.index),
            "mensagem": frase(titulo, usos, base)})
    return faltas


def conferir_chaves(chaves_a: Mapping[str, list[str]], chaves_b: Mapping[str, list[str]]) -> None:
    """Uma chave sem colunas num lado ficaria de fora, e a conciliação sairia sem avisar."""
    vazias = [rotulo_chave(k) for k in {**chaves_a, **chaves_b}
              if not (chaves_a.get(k) and chaves_b.get(k))]
    if len(vazias) == 1:
        raise ValueError(f"A {vazias[0]} da regra está sem colunas. "
                         "Abra a regra e escolha essa chave de novo.")
    if vazias:
        raise ValueError(f"{', '.join(vazias)} da regra estão sem colunas. "
                         "Abra a regra e escolha essas chaves de novo.")


def verificar_colunas(
    fotografia: dict[str, Any], colunas_a: set[str], colunas_b: set[str]
) -> list[str]:
    """O que a configuração usa e a base não tem: chaves, valor, estorno e cancelamento."""
    return [_frase(coluna, usos, fotografia[lado]["nome"])
            for lado, cols in (("base_a", colunas_a), ("base_b", colunas_b)) if fotografia[lado]
            for coluna, usos in _ausentes(fotografia, lado, cols).items()]


def separar_mapeamento(
    pares: Sequence[Par], colunas_a: set[str], colunas_b: set[str]
) -> tuple[list[Par], list[Par]]:
    """(pares que valem para estas bases, pares sem coluna em uma delas)."""
    valem = [p for p in pares if p[0] in colunas_a and p[1] in colunas_b]
    return valem, [p for p in pares if p not in valem]


def aviso_mapeamento(ausentes: Sequence[Par], sem_titulo: Sequence[Par] = ()) -> list[Aviso]:
    """`sem_titulo`: os pares de que só o nome interno diz qual é a coluna."""
    ignorados = [*sem_titulo, *ausentes]
    if not ignorados:
        return []
    motivo = "falta a coluna em uma delas"
    if sem_titulo:
        motivo = (f"{motivo} ou, sem título, não dá para saber qual é" if ausentes
                  else "a coluna não tem título, e não dá para saber qual é")
    return [Aviso(
        "MAPEAMENTO_PARCIAL", ALERTA,
        f"{numero(len(ignorados))} par(es) do mapeamento não valem para estas bases, porque "
        f"{motivo}. No Comparativo, essas colunas saem sem os dados da Base B.",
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


# Partes de um nome de coluna que indicam data ou período ("dt_lcto", "ano_mes").
_DE_PERIODO = {"periodo", "competencia", "mes", "ano", "data", "dt", "emissao"}


def _ano(periodo: str | None) -> str | None:
    m = re.search(r"(?<!\d)(?:19|20)\d{2}(?!\d)", periodo or "")
    return m[0] if m else None


def avisos_de_varias_bases(
    fotografia: dict[str, Any], bases: dict[str, list[dict[str, Any]]]
) -> list[Aviso]:
    """O que pode dar errado ao juntar vários períodos do mesmo lado."""
    avisos: list[Aviso] = []
    for lado in ("base_a", "base_b"):
        partes = bases[lado]
        if len(partes) < 2:
            continue
        letra = lado[-1].upper()
        repetidos = {p: n for p, n in Counter(b["periodo"] for b in partes if b["periodo"]).items() if n > 1}
        if repetidos:
            avisos.append(Aviso(
                "PERIODO_REPETIDO", ALERTA,
                f"A Base {letra} tem mais de uma base do período {', '.join(repetidos)}. Se for o "
                "mesmo arquivo importado duas vezes, os valores contam em dobro.", sum(repetidos.values()),
                [{"base": b["nome"], "período": b["periodo"]} for b in partes
                 if b["periodo"] in repetidos][:MAX_EXEMPLOS]))
        todas = {c["nome"]: c["titulo"] for b in partes for c in b["colunas"]}
        ausentes = [{"coluna": titulo, "falta em": ", ".join(fora)} for nome, titulo in todas.items()
                    if (fora := [b["nome"] for b in partes
                                 if nome not in {c["nome"] for c in b["colunas"]}])]
        if ausentes:
            avisos.append(Aviso(
                "COLUNA_FORA_DE_UMA_BASE", ALERTA,
                f"{numero(len(ausentes))} coluna(s) da Base {letra} não existem em todas as bases "
                "escolhidas e ficam vazias onde faltam.", len(ausentes), ausentes[:MAX_EXEMPLOS]))
        chaves = {rotulo_chave(k["id"]): c for k in fotografia["chaves"] for c in k[letra.lower()]
                  if _DE_PERIODO & set(c.split("_"))}
        if chaves:
            avisos.append(Aviso(
                "CHAVE_COM_PERIODO", ALERTA,
                f"{', '.join(chaves)} usa data ou período ({', '.join(dict.fromkeys(chaves.values()))}). "
                "Uma nota de um mês não encontra a de outro por essa chave.", len(chaves)))
    if fotografia["estorno"] and len({a for b in bases["base_a"] if (a := _ano(b["periodo"]))}) > 1:
        avisos.append(Aviso(
            "ESTORNO_ENTRE_ANOS", ALERTA,
            "As bases contábeis são de anos diferentes. Se o número do documento recomeça a cada "
            "ano, o estorno pode ligar documentos que não têm relação.", 0))
    return avisos
