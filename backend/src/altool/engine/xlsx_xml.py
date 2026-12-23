"""O que o leitor do DuckDB não informa sobre um .xlsx, lido direto do XML.

Largura do cabeçalho, última linha declarada e estilo de data das células. A aba é
descompactada em blocos, uma vez, só até a linha mais distante pedida. Arquivo sem os números
de linha e célula devolve None, e quem chama usa o caminho lento.
"""

from __future__ import annotations

import posixpath
import re
import zipfile
from functools import lru_cache
from typing import Iterable, Sequence
from xml.etree import ElementTree

_BLOCO = 4 * 1024 * 1024
_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
_LINHA = re.compile(rb'<(?:\w+:)?row\b[^>]*?\br="(\d+)"')
_FIM_LINHA = re.compile(rb"</(?:\w+:)?row>")
_CELULA = re.compile(rb'<(?:\w+:)?c\b([^>]*?)(?:/>|>(.*?)</(?:\w+:)?c>)', re.S)
_REF = re.compile(rb'\br="([A-Z]+)\d+"')
_ESTILO = re.compile(rb'\bs="(\d+)"')
_DIMENSAO = re.compile(rb'<(?:\w+:)?dimension\b[^>]*\bref="(?:[A-Z]+\d+:)?[A-Z]+(\d+)"')
# Formatos de data embutidos no Excel (os demais têm código próprio em styles.xml).
_DATAS_EMBUTIDAS = {14, 15, 16, 17, 22, *range(27, 32), 36, *range(50, 59)}


class AbaXlsx:
    def __init__(self, path: str, sheet: str | None = None) -> None:
        with zipfile.ZipFile(path) as z:
            wb = ElementTree.fromstring(z.read("xl/workbook.xml"))
            abas = [e for e in wb.iter() if _nome(e) == "sheet"]
            aba = next((a for a in abas if sheet is None or a.get("name") == sheet), None)
            if aba is None:
                raise ValueError(f"aba não encontrada: {sheet}")
            rels = ElementTree.fromstring(z.read("xl/_rels/workbook.xml.rels"))
            alvo = next(r.get("Target", "") for r in rels if r.get("Id") == aba.get(_REL))
            caminho = alvo[1:] if alvo.startswith("/") else posixpath.normpath(f"xl/{alvo}")
            with z.open(caminho) as f:
                self._inicio = f.read(64 * 1024)
            self._path, self._aba = path, caminho
            self._estilos = z.read("xl/styles.xml") if "xl/styles.xml" in z.namelist() else None
            # Planilhas do Excel antigo para Mac contam os dias a partir de 1904.
            pr = next((e for e in wb.iter() if _nome(e) == "workbookPr"), None)
            self.epoca_1904 = pr is not None and pr.get("date1904") in ("1", "true")

    def ultima_linha(self) -> int | None:
        """Última linha declarada em <dimension>; pode estar errada em arquivo de ERP."""
        m = _DIMENSAO.search(self._inicio)
        return int(m[1]) if m else None

    def ultima_coluna(self, linha: int) -> int | None:
        """Última coluna preenchida da linha (1 = A)."""
        cels = self._celulas([linha]).get(linha)
        if cels is None or any(col is None for col, _, _ in cels):
            return None
        return max((_indice(col) for col, _, cheia in cels if col and cheia), default=0)

    def tem_formato_de_data(self, celulas: Sequence[tuple[int, int]]) -> list[bool | None]:
        """Para cada (linha, coluna): tem formato de data? None se não deu para saber."""
        if self._estilos is None:
            return [None] * len(celulas)
        linhas = self._celulas({linha for linha, _ in celulas})
        datas = _estilos_de_data(self._estilos)
        out: list[bool | None] = []
        for linha, coluna in celulas:
            estilo = next((e for col, e, _ in linhas.get(linha, [])
                           if col and _indice(col) == coluna), None)
            out.append(None if estilo is None else estilo in datas)
        return out

    def _celulas(self, linhas: Iterable[int]) -> dict[int, list[tuple[bytes | None, int, bool]]]:
        """{linha: [(coluna, estilo, tem conteúdo)]}, numa passada pelo arquivo."""
        out: dict[int, list[tuple[bytes | None, int, bool]]] = {}
        with zipfile.ZipFile(self._path) as z, z.open(self._aba) as f:
            buf = f.read(_BLOCO)
            for n in sorted(linhas):
                # Nas células a referência tem letra (r="B7"): só a linha casa com o número puro.
                marca = b' r="%d"' % n
                while (ini := buf.find(marca)) < 0:
                    primeira = _LINHA.search(buf)
                    novo = f.read(_BLOCO)
                    if not novo or (primeira and int(primeira[1]) > n):
                        buf += novo
                        break
                    buf = buf[-64:] + novo
                if ini < 0:
                    continue
                while not (fim := _FIM_LINHA.search(buf, ini)) and (novo := f.read(_BLOCO)):
                    buf += novo
                buf = buf[ini:]
                trecho = buf[: fim.start() - ini] if fim else buf
                out[n] = [
                    ((r[1] if (r := _REF.search(c[1])) else None),
                     (int(e[1]) if (e := _ESTILO.search(c[1])) else 0), bool(c[2]))
                    for c in _CELULA.finditer(trecho)
                ]
        return out


def _nome(e: ElementTree.Element) -> str:
    return str(e.tag).rsplit("}", 1)[-1]


def _indice(letras: bytes) -> int:
    n = 0
    for b in letras:
        n = n * 26 + b - 64
    return n


@lru_cache(maxsize=4)
def _estilos_de_data(styles: bytes) -> frozenset[int]:
    raiz = ElementTree.fromstring(styles)
    proprios = {
        int(e.get("numFmtId", 0)): e.get("formatCode", "")
        for e in raiz.iter() if _nome(e) == "numFmt"
    }
    xfs = next((e for e in raiz if _nome(e) == "cellXfs"), [])
    out = set()
    for i, xf in enumerate(xfs):
        fmt = int(xf.get("numFmtId", 0))
        # Sem os trechos literais ("R$", [Red], \-), só data tem dia ou ano no código.
        codigo = re.sub(r'"[^"]*"|\[[^\]]*\]|[\\_*].', "", proprios.get(fmt, "")).lower()
        if (fmt in proprios and re.search(r"[dy]", codigo)) or (
            fmt not in proprios and fmt in _DATAS_EMBUTIDAS
        ):
            out.add(i)
    return frozenset(out)
