"""Colunas que mudaram de nome de um arquivo para outro. Sem banco.

A regra guarda o nome interno da coluna. Numa base em que ele não existe, ou não prova nada porque a
coluna não tem título, aqui se decide o que usar no lugar (um nome já confirmado, ou o mesmo título
escrito de outro jeito) ou se é preciso perguntar, e em que ordem sugerir.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import lru_cache

PARECIDO = 0.8
MAX_SUGESTOES = 5
IGUAL, LEMBRADA, RECONHECIDA, ESCOLHER = "igual", "lembrada", "reconhecida", "escolher"


@dataclass(frozen=True)
class Coluna:
    """Coluna da planilha, e não do app."""

    nome: str
    titulo: str  # "" se a planilha não tem


@dataclass(frozen=True)
class Nome:
    """Nome que alguém confirmou para uma coluna da regra."""

    titulo: str
    posicao: int  # o lugar dela em `titulos`, a partir de zero
    titulos: tuple[str, ...]  # o layout em que foi confirmado
    dinheiro: bool = False


@dataclass(frozen=True)
class SemTitulo:
    """Onde a coluna sem título da regra está, na base com que a regra foi criada."""

    titulos: tuple[str, ...] = ()  # os da base; vazio se ela já não diz nada da coluna
    posicao: int = 0  # o lugar da coluna neles, a partir de zero


def nome_de_sem_titulo(coluna: str) -> bool:
    """O nome interno é dos que a leitura dá a uma coluna sem título (`col_2`)?"""
    return re.fullmatch(r"col_\d+(_\d+)?", coluna) is not None


@dataclass(frozen=True)
class Achado:
    situacao: str
    usar: str | None
    candidatas: tuple[str, ...] = ()  # em *escolher*, as que vão no topo


@lru_cache(maxsize=4096)  # cada regra conferida dobra de novo os títulos das mesmas bases
def dobrar(titulo: str) -> str:
    """O título sem acento, maiúscula, espaço nem pontuação; o "%" fica."""
    return "".join(
        c for c in unicodedata.normalize("NFKD", titulo).lower() if c.isalnum() or c == "%"
    )


def _aparado(titulo: str) -> str:
    """Como os títulos se comparam quando o acento e o sinal contam."""
    return titulo.strip().casefold()


def em_comum(a: Sequence[str], b: Sequence[str]) -> float:
    """Fração dos títulos do maior layout que o outro também tem; os vazios não contam."""
    x, y = (Counter(t for t in map(_aparado, layout) if t) for layout in (a, b))
    maior = max(x.total(), y.total())
    return (x & y).total() / maior if maior else 0.0


def parecidos(a: Sequence[str], b: Sequence[str]) -> bool:
    return tuple(a) == tuple(b) or em_comum(a, b) >= PARECIDO


def achar(
    coluna: str, titulo: str, colunas: Sequence[Coluna], nomes: Sequence[Nome],
    sem_titulo: Collection[SemTitulo] = (),
) -> Achado:
    """O que usar, numa base com `colunas`, no lugar da `coluna` da regra, de título `titulo`.

    `sem_titulo`, se ela não tem um: o lugar dela na base de cada regra que a usa. Aí, a base ter uma
    coluna com o mesmo nome não prova nada: ele conta desde a coluna A, e a tabela pode começar em
    outra. A confirmada para estes mesmos títulos é *lembrada*, também quando tem o nome da regra.
    """
    existe = any(c.nome == coluna for c in colunas)
    if existe and not sem_titulo:
        return Achado(IGUAL, coluna)
    pelos_titulos = _pelos_titulos(titulo, colunas, nomes)
    layout = tuple(c.titulo for c in colunas)
    if not sem_titulo or any(n.titulos == layout for n in nomes):
        return pelos_titulos

    # Com os mesmos títulos da base da regra, é a do mesmo lugar.
    no_lugar = {colunas[s.posicao].nome for s in sem_titulo if s.titulos == layout}
    outros_titulos = any(s.titulos != layout for s in sem_titulo)
    if no_lugar == {coluna} and not outros_titulos:
        return Achado(IGUAL, coluna)
    possiveis = no_lugar | ({coluna} if existe and outros_titulos else set())
    if not possiveis:
        return pelos_titulos
    if not no_lugar:
        # Os títulos apontam para outra? Então nem ela nem a do mesmo nome vem preenchida.
        possiveis.update([pelos_titulos.usar] if pelos_titulos.usar else pelos_titulos.candidatas)
    achadas = tuple(c.nome for c in colunas if c.nome in possiveis)
    if len(achadas) == 1:
        return Achado(RECONHECIDA, achadas[0])
    return Achado(ESCOLHER, None, achadas)


def _pelos_titulos(titulo: str, colunas: Sequence[Coluna], nomes: Sequence[Nome]) -> Achado:
    """Sem olhar o nome interno: pelos nomes confirmados e, depois, pelo título da regra."""
    layout = tuple(c.titulo for c in colunas)
    por_titulo: dict[str, list[str]] = {}
    for c in colunas:
        if aparado := _aparado(c.titulo):
            por_titulo.setdefault(aparado, []).append(c.nome)

    def a_unica(confirmado: str) -> str | None:
        """A coluna com o título confirmado, se ele existe uma vez só nesta base."""
        achadas = por_titulo.get(_aparado(confirmado), [])
        return achadas[0] if len(achadas) == 1 else None

    def na_ordem(achadas: Collection[str]) -> tuple[str, ...]:
        return tuple(c.nome for c in colunas if c.nome in achadas)

    lembradas: list[tuple[tuple[bool, float], str]] = []
    for n in nomes:
        if not parecidos(n.titulos, layout):
            continue
        identico = n.titulos == layout
        usar = a_unica(n.titulo)
        # Título vazio ou repetido só vale em layout idêntico, pelo lugar. O nome interno não serve:
        # o `col_2` da coluna sem título conta desde a coluna A, e a tabela pode começar em outra.
        if usar is None and identico and colunas[n.posicao].titulo == n.titulo:
            usar = colunas[n.posicao].nome
        if usar is not None:
            lembradas.append(((identico, em_comum(n.titulos, layout)), usar))
    if lembradas:
        melhor = max(grau for grau, _ in lembradas)
        achadas = na_ordem({usar for grau, usar in lembradas if grau == melhor})
        if len(achadas) == 1:
            return Achado(LEMBRADA, achadas[0])
        return Achado(ESCOLHER, None, achadas)

    dobrado = dobrar(titulo)
    possiveis = {c.nome for c in colunas if dobrado and dobrar(c.titulo) == dobrado}
    possiveis.update(usar for n in nomes if (usar := a_unica(n.titulo)) is not None)
    achadas = na_ordem(possiveis)
    if len(achadas) == 1:
        return Achado(RECONHECIDA, achadas[0])
    return Achado(ESCOLHER, None, achadas)


def sem_repetir(
    achados: Mapping[str, Achado], lugares: Iterable[Collection[str]]
) -> dict[str, Achado]:
    """Impede que dois lugares da mesma chave (ou do mesmo estorno) caiam na mesma coluna.

    Cada item de `lugares` são as colunas da regra que não podem coincidir. Onde coincidem, só a
    *igual* fica; as outras viram *escolher*, com a coluna disputada no topo.
    """
    resultado = dict(achados)
    for lugar in lugares:
        no_lugar = {coluna: achados[coluna] for coluna in lugar if coluna in achados}
        usos = Counter(a.usar for a in no_lugar.values())
        for coluna, a in no_lugar.items():
            if a.usar is not None and usos[a.usar] > 1 and a.situacao != IGUAL:
                resultado[coluna] = Achado(ESCOLHER, None, (a.usar,))
    return resultado


def _abrevia(a: str, b: str) -> bool:
    """Mesma primeira letra, e as letras do curto aparecem na ordem dentro do longo."""
    curto, longo = sorted((a, b), key=len)
    if not curto or curto[0] != longo[0]:
        return False
    resto = iter(longo)
    return all(letra in resto for letra in curto)


def ordenar(
    titulo: str,
    colunas: Sequence[Coluna],
    *,
    primeiro: Collection[str] = (),
    passam: Collection[str] | None = None,
) -> list[str]:
    """Os nomes das `colunas`, da sugestão mais provável à menos.

    `primeiro` vai no topo; depois as que `passam` no teste do papel (None: não há teste), as
    abreviações e, por fim, a semelhança do texto.
    """
    alvo = dobrar(titulo)

    def chave(item: tuple[int, Coluna]) -> tuple[bool, bool, bool, float, int]:
        posicao, c = item
        outro = dobrar(c.titulo)
        return (
            c.nome not in primeiro,
            passam is not None and c.nome not in passam,
            not _abrevia(alvo, outro),
            -SequenceMatcher(None, alvo, outro).ratio(),
            posicao,
        )

    return [c.nome for _, c in sorted(enumerate(colunas), key=chave)]
