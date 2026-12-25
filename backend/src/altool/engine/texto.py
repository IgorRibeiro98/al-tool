"""Arquivos de texto (.txt/.csv): codificação, separador e leitura sem adivinhar tipo.

O DuckDB só lê cp1252 com uma extensão baixada da internet. Aqui o arquivo é convertido para
UTF-8 num temporário, sem depender de nada.
"""

from __future__ import annotations

import codecs
import csv
import os
import re
import tempfile
from contextlib import contextmanager
from itertools import islice
from typing import Iterator

import duckdb

_BLOCO = 1 << 20
_SEPARADORES = (";", "\t", "|", ",")  # no empate, vale o primeiro
# Colunas lidas além do cabeçalho: separador sobrando no fim da linha não é erro, valor é.
_FOLGA = 20

csv.field_size_limit(1 << 30)


def detectar_codificacao(path: str) -> str:
    """"utf-8", "utf-8-sig", "utf-16" ou "cp1252" (o padrão do Windows no Brasil)."""
    with open(path, "rb") as f:
        inicio = f.read(4)
        if inicio.startswith(codecs.BOM_UTF8):
            return "utf-8-sig"
        if inicio.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
            return "utf-16"
        f.seek(0)
        decoder, codificacao = codecs.getincrementaldecoder("utf-8")(), "utf-8"
        while bloco := f.read(_BLOCO):
            if b"\0" in bloco:
                raise ValueError(
                    "O arquivo não é um texto. Exporte o relatório de novo em Excel ou TXT.")
            if codificacao == "utf-8":
                try:
                    decoder.decode(bloco)
                except UnicodeDecodeError:
                    codificacao = "cp1252"
        # Um caractere cortado no fim do arquivo também não é UTF-8.
        if codificacao == "utf-8" and decoder.getstate()[0]:
            codificacao = "cp1252"
    return codificacao


@contextmanager
def como_utf8(path: str) -> Iterator[str]:
    """Caminho do conteúdo em UTF-8: o próprio arquivo ou um temporário, apagado no fim."""
    codificacao = detectar_codificacao(path)
    if codificacao == "utf-8":
        yield path
        return
    fd, destino = tempfile.mkstemp(suffix=".txt")
    try:
        with open(path, encoding=codificacao, errors="replace", newline="") as origem, open(
                fd, "w", encoding="utf-8", newline="") as saida:
            while bloco := origem.read(_BLOCO):
                saida.write(bloco)
        yield destino
    finally:
        os.unlink(destino)


def _cabecalho(path: str, linha: int) -> tuple[str, int]:
    """(separador, quantidade de colunas) pela linha do cabeçalho."""
    with open(path, encoding="utf-8", newline="") as f:
        texto = next(islice(f, linha - 1, None), None)
    if texto is None:
        raise ValueError(f"O arquivo termina antes da linha {linha}.")
    if re.match(r"\|0000\|", texto):
        raise ValueError(
            "O arquivo é um SPED: cada linha tem um tipo de registro, e não uma tabela. "
            "Exporte o relatório em Excel ou TXT.")
    fora_das_aspas = re.sub(r'"[^"]*"', "", texto)
    separador = max(_SEPARADORES, key=fora_das_aspas.count)
    if not fora_das_aspas.count(separador):
        raise ValueError(
            f"Não foi possível identificar o separador de colunas. A linha {linha} tem uma coluna "
            "só: confira se ela é a do cabeçalho.")
    return separador, len(next(csv.reader([texto], delimiter=separador)))


def _linha_com_sobra(path: str, linha: int, separador: str, colunas: int, aspas: bool) -> int | None:
    """Número da primeira linha com valor depois da última coluna do cabeçalho."""
    with open(path, encoding="utf-8", newline="") as f:
        leitor = csv.reader(islice(f, linha - 1, None), delimiter=separador,
                            quoting=csv.QUOTE_MINIMAL if aspas else csv.QUOTE_NONE)
        return next((linha - 1 + leitor.line_num for campos in leitor
                     if any(c.strip() for c in campos[colunas:])), None)


def ler_texto(
    con: duckdb.DuckDBPyConnection, path: str, tabela: str, *, header_row: int, start_col: int
) -> None:
    """Carrega `tabela` (temporária) com tudo em texto; a linha 0 é o cabeçalho."""
    with como_utf8(path) as utf8:
        separador, colunas = _cabecalho(utf8, header_row)
        if start_col > colunas:
            raise ValueError(f"O cabeçalho só tem {colunas} coluna(s); a inicial é a {start_col}.")
        nomes = [f"c{i}" for i in range(colunas + _FOLGA)]
        tipos = ", ".join(f"'{n}': 'VARCHAR'" for n in nomes)

        def ler(aspas: bool) -> None:
            q = "'\"'" if aspas else "''"
            # auto_detect=false: a detecção trataria linhas com "#" como comentário e escolheria
            # colunas e aspas só pelo começo do arquivo.
            con.execute(
                f"CREATE OR REPLACE TEMP TABLE {tabela} AS "
                f"SELECT {', '.join(nomes[start_col - 1:])} FROM read_csv(?, auto_detect=false, "
                f"header=false, columns={{{tipos}}}, skip={header_row - 1}, delim='{separador}', "
                f"quote={q}, escape={q}, comment='', null_padding=true, parallel=false, "
                "max_line_size=16000000)", [utf8])

        aspas = True
        try:
            ler(aspas)
        except duckdb.OutOfMemoryException:
            raise
        except duckdb.Error:
            # Aspas soltas ('"ABC" LTDA'): aí elas são parte do texto.
            aspas = False
            try:
                ler(aspas)
            except duckdb.OutOfMemoryException:
                raise
            except duckdb.Error as e:
                sobra = _linha_com_sobra(utf8, header_row, separador, colunas, aspas)
                m = re.search(r"Line: (\d+)", str(e))
                raise ValueError(
                    _mensagem_sobra(sobra, colunas) if sobra
                    else f"Não foi possível ler a linha {m[1]} do arquivo." if m
                    else "Não foi possível ler o arquivo como tabela.") from e
        sobras = " OR ".join(f"trim({n}) <> ''" for n in nomes[colunas:])
        if con.execute(f"SELECT 1 FROM {tabela} WHERE {sobras} LIMIT 1").fetchone():
            sobra = _linha_com_sobra(utf8, header_row, separador, colunas, aspas)
            raise ValueError(_mensagem_sobra(sobra, colunas))


def _mensagem_sobra(linha: int | None, colunas: int) -> str:
    onde = f"A linha {linha}" if linha else "Uma linha"
    return (f"{onde} tem mais colunas do que o cabeçalho ({colunas}). O separador pode estar dentro "
            "de um texto sem aspas.")
