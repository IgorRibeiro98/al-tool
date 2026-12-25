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


def sem_o_periodo(nome: str, periodo: str | None) -> str:
    """O nome da base sem o período dela: "Livro_122025", de 12/2025 → "Livro_ ".

    Nunca encosta em outro dígito, e uma data completa fica inteira. Outro período também fica. A
    leitura é a de apps/client/src/lib/periodo.ts, mais simples.
    """
    chave = normalizar_periodo(periodo)
    if chave is None:
        return nome
    ano, mes = chave.split("-")
    solto = mes if mes[0] == "1" else f"0?{mes[1]}"  # sem o zero, só com separador: "12025" não é janeiro
    sep = "[-_./ ]"
    data = (rf"[0-9]{{1,2}}(?P<s1>{sep})[0-9]{{1,2}}(?P=s1){ano}"
            rf"|{ano}(?P<s2>{sep})[0-9]{{1,2}}(?P=s2)[0-9]{{1,2}}")
    mes_e_ano = f"{mes}{ano}|{ano}{mes}|{solto}{sep}{ano}|{ano}{sep}{solto}"
    # A data vem antes na busca: assim, o mês de dentro dela não é achado.
    return re.sub(rf"(?<![0-9])(?:(?P<data>{data})|{mes_e_ano})(?![0-9])",
                  lambda m: m["data"] or " ", nome)
