"""Escrita de `.xlsx` grandes: o DuckDB monta o XML de cada linha e o Python só compacta e grava.

Escrever célula a célula em Python era quase todo o tempo do export. Aqui o XML é nosso, do
começo ao fim: nada depende do formato que outra biblioteca gera.
"""

from __future__ import annotations

import os
import re
import zipfile
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from math import ceil
from typing import Iterator, Sequence
from xml.sax.saxutils import escape, quoteattr

import duckdb

from .ingest import col_letter

MAX_LINHAS_ABA = 1_048_575  # limite do Excel, sem o cabeçalho
_MAX_TEXTO = 32_767  # limite do Excel por célula
# Medido em 200 mil linhas × 48 colunas: lotes ou núcleos a mais só gastam memória.
_CELULAS_POR_LOTE = 100_000
_NUCLEOS = 3
_NIVEL_ZIP = 4

# O que o XML 1.0 não aceita. O Excel guarda como _x0001_.
_CONTROLE = [c for c in range(32) if c not in (9, 10)]
_TEM_CONTROLE = r"[\x{00}-\x{08}\x{0B}-\x{1F}]"
_PARECE_ESCAPE = "_x[0-9a-fA-F]{4}_"


@dataclass(frozen=True)
class Celula:
    """Expressão SQL de uma coluna. `texto`: em coluna numérica, o que sair não nulo daqui entra
    como texto no lugar do número."""

    sql: str
    numero: bool = False
    texto: str | None = None


@dataclass(frozen=True)
class Bloco:
    """Linhas de `tabela` (apelido `b`), na ordem de `rowid`, com uma cor de fundo."""

    tabela: str
    celulas: Sequence[Celula]
    cor: str
    juncao: str = ""


def gravar_xlsx(
    con: duckdb.DuckDBPyConnection, path: str, *, aba: str, titulos: Sequence[str],
    cor_cabecalho: str, blocos: Sequence[Bloco],
) -> int:
    """Grava os blocos empilhados e devolve o total de linhas. Passando do limite, continua em
    outra aba, com o cabeçalho repetido."""
    totais = [int(con.execute(f'SELECT count(*) FROM "{b.tabela}"').fetchone()[0])  # type: ignore[index]
              for b in blocos]
    total = sum(totais)
    n_abas = max(1, ceil(total / MAX_LINHAS_ABA))
    nomes = [aba if i == 0 else f"{aba} ({i + 1})" for i in range(n_abas)]
    ultima_coluna = col_letter(len(titulos))
    cabecalho = '<row r="1">' + "".join(
        f'<c r="{col_letter(i)}1" s="1" t="inlineStr"><is><t xml:space="preserve">{_texto(t)}</t></is></c>'
        for i, t in enumerate(titulos, 1)) + "</row>"

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=_NIVEL_ZIP) as zf:
        for nome, conteudo in _partes(nomes, cor_cabecalho, blocos):
            zf.writestr(nome, conteudo)
        lotes = _lotes(con, blocos, totais)
        for i in range(n_abas):
            linhas = min(total - i * MAX_LINHAS_ABA, MAX_LINHAS_ABA)
            with zf.open(f"xl/worksheets/sheet{i + 1}.xml", "w", force_zip64=True) as f:
                f.write(
                    f'{_XML}<worksheet xmlns="{_NS}"><dimension ref="A1:{ultima_coluna}{linhas + 1}"/>'
                    f"<sheetData>{cabecalho}".encode())
                feitas = 0
                while feitas < linhas:
                    n, xml = next(lotes)
                    f.write(xml)
                    feitas += n
                f.write(b"</sheetData></worksheet>")
    return total


# ----------------------------------------------------------------------- linhas
def _lotes(
    con: duckdb.DuckDBPyConnection, blocos: Sequence[Bloco], totais: Sequence[int]
) -> Iterator[tuple[int, bytes]]:
    """(linhas, XML) em ordem. Nenhum lote passa de uma aba para a outra."""
    def tarefas() -> Iterator[tuple[str, list[int]]]:
        posicao = 0
        for i, (bloco, total) in enumerate(zip(blocos, totais)):
            # Uma linha excluída deixa um buraco no rowid: aí vale a posição, contada à parte.
            ultimo = con.execute(f'SELECT max(rowid) FROM "{bloco.tabela}"').fetchone()
            continuo = not total or (ultimo and ultimo[0] == total - 1)
            sql, feitas = _sql_das_linhas(bloco, 2 + 2 * i, bool(continuo)), 0
            lote = max(1, _CELULAS_POR_LOTE // len(bloco.celulas))
            while feitas < total:
                na_aba = posicao % MAX_LINHAS_ABA
                n = min(lote, total - feitas, MAX_LINHAS_ABA - na_aba)
                yield sql, [feitas, feitas + n, na_aba + 2 - feitas]
                feitas += n
                posicao += n

    def montar(sql: str, params: list[int]) -> tuple[int, bytes]:
        cur = con.cursor()
        try:
            linhas = cur.execute(sql, params).fetchall()
        finally:
            cur.close()
        esperadas = params[1] - params[0]
        if len(linhas) != esperadas:
            raise RuntimeError(f"export: {len(linhas)} linhas num lote de {esperadas}")
        return esperadas, "".join([x[0] for x in linhas]).encode()

    # Cada lote cabe num grupo de linhas do DuckDB, que não o divide entre núcleos.
    nucleos = max(1, min((os.cpu_count() or 2) - 1, _NUCLEOS))
    fila: deque[Future[tuple[int, bytes]]] = deque()
    with ThreadPoolExecutor(nucleos, thread_name_prefix="xlsx") as pool:
        try:
            for sql, params in tarefas():
                fila.append(pool.submit(montar, sql, params))
                if len(fila) > nucleos:
                    yield fila.popleft().result()
            while fila:
                yield fila.popleft().result()
        finally:
            for f in fila:
                f.cancel()


def _sql_das_linhas(bloco: Bloco, estilo: int, continuo: bool) -> str:
    """Parâmetros: primeira posição, posição final (fora) e o que soma à posição para dar a linha
    da planilha."""
    dentro: list[str] = []
    partes = [f"""'<row r="', n, '" s="{estilo}" customFormat="1">'"""]
    for i, c in enumerate(bloco.celulas):
        ref = f"""'<c r="{col_letter(i + 1)}', n, '" s="""
        dentro.append(f"{c.sql} AS c{i}")
        texto = f"""{ref}"{estilo}" t="inlineStr"><is><t', {{0}}, '</t></is></c>'"""
        if not c.numero:
            partes.append(texto.format(_conteudo(f"c{i}")))
            continue
        numero = f"""{ref}"{estilo + 1}"><v>', CAST(c{i} AS VARCHAR), '</v></c>'"""
        if c.texto is None:
            partes.append(numero)
        else:
            dentro.append(f"{c.texto} AS t{i}")
            partes.append(f"CASE WHEN t{i} IS NULL THEN concat({numero}) "
                          f"ELSE concat({texto.format(_conteudo(f't{i}'))}) END")
    pos, posicoes = "b.rowid", ""
    if not continuo:
        pos, posicoes = "p.pos", (
            "JOIN (SELECT rowid AS rid, row_number() OVER (ORDER BY rowid) - 1 AS pos "
            f'FROM "{bloco.tabela}") p ON p.rid = b.rowid')
    xml = "concat(" + ", ".join(partes) + ", '</row>')"
    # Raro: só as linhas com caractere de controle, ou com algo que parece o escape dele.
    limpo = f"regexp_replace(x, '({_PARECE_ESCAPE})', '_x005F\\1', 'g')"
    for codigo in _CONTROLE:
        limpo = f"replace({limpo}, chr({codigo}), '_x{codigo:04X}_')"
    return (
        f"SELECT CASE WHEN regexp_matches(x, '{_TEM_CONTROLE}|{_PARECE_ESCAPE}') "
        f"THEN {limpo} ELSE x END FROM ("
        f"SELECT i, {xml} AS x FROM ("
        f"SELECT {pos} AS i, CAST({pos} + $3 AS VARCHAR) AS n, {', '.join(dentro)} "
        f'FROM "{bloco.tabela}" b {posicoes} {bloco.juncao} '
        f"WHERE {pos} >= $1 AND {pos} < $2)) ORDER BY i"
    )


def _conteudo(ref: str) -> str:
    """O fim da marca <t> e o texto. Sem `preserve`, o Excel tira os espaços das pontas."""
    curto = f"CASE WHEN strlen({ref}) > {_MAX_TEXTO} THEN left({ref}, {_MAX_TEXTO}) ELSE {ref} END"
    return (
        f"CASE WHEN trim({ref}, ' \t\n') = {ref} THEN '>' ELSE ' xml:space=\"preserve\">' END, "
        f"replace(replace(replace({curto}, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')")


# ---------------------------------------------------------------- resto do arquivo
_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PACOTE = "http://schemas.openxmlformats.org/package/2006"
_TIPO_REL = "application/vnd.openxmlformats-package.relationships+xml"
BRANCO = '<color rgb="FFFFFFFF"/>'
_TIPO = "application/vnd.openxmlformats-officedocument.spreadsheetml"


def _texto(valor: str) -> str:
    """Texto do cabeçalho no XML, com as mesmas regras das linhas."""
    valor = re.sub(f"({_PARECE_ESCAPE})", r"_x005F\1", valor[:_MAX_TEXTO])
    return escape("".join(f"_x{ord(c):04X}_" if ord(c) in _CONTROLE else c for c in valor))


def _partes(
    abas: Sequence[str], cor_cabecalho: str, blocos: Sequence[Bloco]
) -> Iterator[tuple[str, str]]:
    """(nome no arquivo, conteúdo) de tudo menos as linhas."""
    numeros = range(1, len(abas) + 1)
    yield "[Content_Types].xml", (
        f'{_XML}<Types xmlns="{_PACOTE}/content-types">'
        f'<Default Extension="rels" ContentType="{_TIPO_REL}"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f'<Override PartName="/xl/workbook.xml" ContentType="{_TIPO}.sheet.main+xml"/>'
        f'<Override PartName="/xl/styles.xml" ContentType="{_TIPO}.styles+xml"/>'
        + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" '
                  f'ContentType="{_TIPO}.worksheet+xml"/>' for i in numeros) + "</Types>")
    yield "_rels/.rels", (
        f'{_XML}<Relationships xmlns="{_PACOTE}/relationships"><Relationship Id="rId1" '
        f'Type="{_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
    yield "xl/workbook.xml", (
        f'{_XML}<workbook xmlns="{_NS}" xmlns:r="{_REL}"><sheets>'
        + "".join(f'<sheet name={quoteattr(nome)} sheetId="{i}" r:id="rId{i}"/>'
                  for i, nome in zip(numeros, abas)) + "</sheets></workbook>")
    yield "xl/_rels/workbook.xml.rels", (
        f'{_XML}<Relationships xmlns="{_PACOTE}/relationships">'
        + "".join(f'<Relationship Id="rId{i}" Type="{_REL}/worksheet" '
                  f'Target="worksheets/sheet{i}.xml"/>' for i in numeros)
        + f'<Relationship Id="rId{len(abas) + 1}" Type="{_REL}/styles" Target="styles.xml"/>'
        "</Relationships>")
    # Estilos: 0 padrão, 1 cabeçalho e, para cada bloco, um de texto e um de valor.
    cores = [cor_cabecalho, *(b.cor for b in blocos)]
    fundos = "".join(
        f'<fill><patternFill patternType="solid"><fgColor rgb="FF{c.lstrip("#")}"/>'
        '<bgColor indexed="64"/></patternFill></fill>' for c in cores)
    linhas = "".join(
        f'<xf numFmtId="0" fontId="0" fillId="{i}" borderId="0" xfId="0" applyFill="1"/>'
        f'<xf numFmtId="4" fontId="0" fillId="{i}" borderId="0" xfId="0" applyFill="1" '
        'applyNumberFormat="1"/>' for i in range(3, len(blocos) + 3))
    fonte = '<sz val="11"/>{}<name val="Calibri"/><family val="2"/>'
    yield "xl/styles.xml", (
        f'{_XML}<styleSheet xmlns="{_NS}">'
        f'<fonts count="2"><font>{fonte.format("")}</font>'
        f'<font><b/>{fonte.format(BRANCO)}</font></fonts>'
        f'<fills count="{len(cores) + 2}"><fill><patternFill patternType="none"/></fill>'
        f'<fill><patternFill patternType="gray125"/></fill>{fundos}</fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        f'<cellXfs count="{2 + 2 * len(blocos)}">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" '
        'applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
        f'{linhas}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/>'
        "</cellStyles></styleSheet>")
