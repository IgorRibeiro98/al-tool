"""Busca nos resultados de uma conciliação: chaves ou qualquer coluna das duas bases."""

from __future__ import annotations

import re
from typing import Any, Sequence

import duckdb

from ..domain.chaves import normalizar_parte, rotulo_chave
from ..engine.sql_chaves import parte_sql
from ..engine.sql_valores import usa_ponto_milhar, valor_sql

TODAS_AS_CHAVES = "__chaves__"
_COLUNA = "col:"

Par = tuple[str, str]
Colunas = dict[str, list[str]]  # {"base_a": nomes internos, "base_b": nomes internos}


def _titulo(texto: str) -> str:
    return " ".join(texto.split()).casefold()


def colunas_pesquisaveis(foto: dict[str, Any], pares: Sequence[Par]) -> dict[str, Colunas]:
    """{título: colunas em cada base}, com as de nota primeiro.

    As colunas das duas bases andam juntas quando têm o mesmo título ou quando `pares` as liga
    ("Nota Fiscal AA" na A e "NotaFiscalAA" na B).
    """
    out: dict[str, Colunas] = {}
    por_titulo: dict[str, str] = {}  # título comparável → título exibido
    for lado in ("base_a", "base_b"):
        for c in (foto[lado] or {"colunas": []})["colunas"]:
            ligadas = {a for a, b in pares if b == c["nome"]} if lado == "base_b" else set()
            dono = por_titulo.get(_titulo(c["titulo"])) or next(
                (t for t, cols in out.items() if ligadas & set(cols["base_a"])
                 and not cols["base_b"]), None)
            if dono is None:
                dono = por_titulo[_titulo(c["titulo"])] = c["titulo"]
                out[dono] = {"base_a": [], "base_b": []}
            out[dono][lado].append(c["nome"])
    return dict(sorted(out.items(), key=lambda i: "nota" not in _titulo(i[0])))


def opcoes(chaves: Sequence[str], colunas: dict[str, Colunas]) -> list[dict[str, str]]:
    """O que a tela oferece em "Buscar em"."""
    return [
        *([{"id": TODAS_AS_CHAVES, "label": "Todas as chaves"}] if chaves else []),
        *({"id": k, "label": rotulo_chave(k)} for k in chaves),
        *({"id": f"{_COLUNA}{t}", "label": t} for t in colunas),
    ]


def pode_ser_data(termo: str) -> bool:
    """`como_na_tela_sql` pode achar numa data o que o texto guardado não tem. Só a barra e o espaço são dela."""
    return re.fullmatch(r"[0-9/: ]*[/ ][0-9/: ]*", termo) is not None


def pode_ser_dinheiro(termo: str) -> bool:
    """É um pedaço de "-1.034.567,80"."""
    return re.fullmatch(r"-?[0-9]{0,3}(\.[0-9]{3})*(\.[0-9]{0,2}|,[0-9]{0,2})?", termo) is not None


def como_na_tela_sql(ref: str, *, valor: bool = False, ponto_milhar: bool = False) -> str:
    """O texto da célula como a tela o escreve: "03/05/2024", "1.034,00". O negativo sai com hífen."""
    dia = r"^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?$"
    com_hora = r"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$"
    t = f"CAST({ref} AS VARCHAR)"
    texto = (f"CASE WHEN regexp_matches({t}, '{com_hora}') AND {t}[12:19] <> '00:00:00' "
             f"THEN regexp_replace({t}, '{com_hora}', '\\3/\\2/\\1 \\4') "
             f"ELSE regexp_replace({t}, '{dia}', '\\3/\\2/\\1') END")
    if not valor:
        return f"({texto})"
    # O navegador arredonda o número como ele se escreve, com a metade para cima: 0.125 → 0,13; 1.005 → 1,01.
    # Passar pelo texto é lento, e só muda algo perto da metade; dos muito grandes, a conta não a vê.
    centavos = ("CASE WHEN abs(n) < 1e9 AND abs((abs(n) * 100) % 1 - 0.5) > 0.001 THEN n ELSE "
                "COALESCE(CAST(TRY_CAST(CAST(n AS VARCHAR) AS DECIMAL(38, 2)) AS DOUBLE), n) END")
    # A lista tem só o número da célula: ele se repete na conta, e assim é lido uma vez.
    return (f"(list_transform([{valor_sql(ref, ponto_milhar=ponto_milhar)}], lambda n: "
            f"CASE WHEN n IS NULL OR isinf(n) THEN {texto} WHEN abs(n) < 0.005 THEN '0,00' "
            f"ELSE translate(format('{{:,.2f}}', {centavos}), ',.', '.,') END)[1])")


def contem(
    refs: Sequence[str], termo: str, *, normalizado: bool = True
) -> tuple[str, list[object]]:
    """Algum dos textos contém o termo, como digitado ou normalizado ("000123" → "123")."""
    termos = {termo}
    normal = normalizar_parte(termo) if normalizado else None
    if normal and normal != "0":
        termos.add(normal)
    padroes = ["%" + t.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
               for t in sorted(termos)]
    testes = [f"CAST({ref} AS VARCHAR) ILIKE ? ESCAPE '\\'" for ref in refs for _ in padroes]
    return " OR ".join(testes), padroes * len(refs)


def filtro(
    con: duckdb.DuckDBPyConnection, termo: str, onde: str | None, *,
    chaves: Sequence[str], colunas: dict[str, Colunas], foto: dict[str, Any] | None,
) -> tuple[str, list[object]]:
    """Condição SQL sobre a tabela de resultado. ValueError se `onde` não existe."""
    termo, onde = termo.strip(), onde or TODAS_AS_CHAVES
    if onde == TODAS_AS_CHAVES or onde in chaves:
        alvo = list(chaves) if onde == TODAS_AS_CHAVES else [onde]
        sql, params = contem([f'"{k}"' for k in alvo], termo)
        return f"({sql or 'false'})", params
    titulo = onde.removeprefix(_COLUNA)
    if foto is None or titulo == onde or titulo not in colunas:
        raise ValueError("Não dá para buscar nessa coluna.")
    partes: list[str] = []
    params = []
    for origem, lado in (("A", "base_a"), ("B", "base_b")):
        nomes = colunas[titulo][lado]
        if not nomes:
            continue
        base = foto[lado]
        sql, p = contem([f'"{n}"' for n in nomes], termo)
        monetarias = {c["nome"] for c in base["colunas"] if c["monetaria"]}
        for n in nomes:
            if n in monetarias and (valor := normalizar_parte(termo, valor=True)):
                pm = usa_ponto_milhar(con, base["tabela"], n)
                ref = f'"{n}"'
                sql += f" OR {parte_sql(ref, valor=True, ponto_milhar=pm)} = ?"
                p.append(valor)
        partes.append(f"(origem = '{origem}' AND row_id IN "
                      f'(SELECT rowid FROM "{base["tabela"]}" WHERE {sql}))')
        params += p
    return f"({' OR '.join(partes)})", params
