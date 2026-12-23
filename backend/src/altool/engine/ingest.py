"""Ingestão de planilhas → DuckDB.

Substitui o pipeline manual da v1 (StreamingIngestPipeline.ts + conversion_worker.py +
arquivos Arrow) por `read_xlsx` nativo do DuckDB: streaming, spill-to-disk, baixa RAM.

Validado nos dados reais (storage/ref): 429k linhas × 73 colunas / 148MB → ~12s, pico ~508MB
sob PRAGMA memory_limit='900MB' (ver tests/integration/test_ingest_real.py).

Lemos tudo como texto (all_varchar) — fiel à planilha, sem cast lossy no ingest. A tipagem
(monetário/numérico) é aplicada nas etapas de compute por `sql_valores` (ex.: "2790022,95").

Exceção: data do .xlsx é só um número com formato de data, e all_varchar devolve o número
("45992"). `_expressoes_de_data` regrava essas colunas como ISO ("2025-12-01"), o mesmo texto
que o caminho do calamine (.xlsb/.xls) produz e que o export converte para dd/mm/aaaa.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import duckdb

from ..domain.columns import sanitize_column_name
from .xlsx_xml import AbaXlsx

# Linha máxima do formato xlsx (limite do Excel).
_XLSX_MAX_ROW = 1_048_576
# Maior data do Excel (31/12/9999) como número serial.
_EXCEL_MAX_DATE = 2_958_465
# Linhas lidas além da última declarada, para desconfiar da declaração.
_FOLGA = 100


def col_letter(n: int) -> str:
    """Índice de coluna 1-based → letra do Excel (1→A, 26→Z, 27→AA, 73→BU)."""
    if n < 1:
        raise ValueError(f"coluna deve ser >= 1, recebido {n}")
    s = ""
    while n > 0:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


@dataclass(frozen=True)
class IngestSpec:
    """Configuração de leitura por base (a v1 chama de header/coluna inicial)."""

    header_row: int  # linha do cabeçalho, 1-based (Razão=6, Livro=5)
    start_col: int = 1  # coluna inicial, 1-based (Razão=2/'B', Livro=1/'A')
    sheet: str | None = None  # None → primeira planilha
    max_scan_cols: int = 512  # largura máx. para detectar fim das colunas


@dataclass(frozen=True)
class ResultadoIngestao:
    linhas: int
    colunas: list[tuple[str, str]]  # (título na planilha, nome interno)
    vazias: int = 0  # linhas em branco ignoradas, entre a primeira e a última preenchida
    linhas_vazias: list[int] = field(default_factory=list)  # números na planilha, se conhecidos


def ingest(
    con: duckdb.DuckDBPyConnection, path: str, table: str, spec: IngestSpec
) -> ResultadoIngestao:
    """Lê o arquivo em `table`, pela extensão. Falhar no meio não deixa a tabela pela metade."""
    ext = Path(path).suffix.lower()
    leitor = {".xlsx": _ler_xlsx, ".xlsb": _ler_calamine, ".xls": _ler_calamine,
              ".csv": _ler_csv, ".txt": _ler_csv}.get(ext)
    if leitor is None:
        raise ValueError(f"formato não suportado: {ext} ({path})")
    return _ingerir(con, path, table, spec, leitor)


def ingest_calamine(
    con: duckdb.DuckDBPyConnection, path: str, table: str, spec: IngestSpec
) -> ResultadoIngestao:
    """O caminho de .xlsb/.xls, que também lê .xlsx."""
    return _ingerir(con, path, table, spec, _ler_calamine)


# Cada leitor carrega a temporária `_lidas`: linha 0 = cabeçalho, linhas vazias incluídas, e
# devolve a aba quando ainda há datas a converter.
Leitor = Callable[[duckdb.DuckDBPyConnection, str, IngestSpec], "AbaXlsx | None"]


def _ingerir(
    con: duckdb.DuckDBPyConnection, path: str, table: str, spec: IngestSpec, leitor: Leitor
) -> ResultadoIngestao:
    try:
        aba = leitor(con, path, spec)
        fisicas = [d[0] for d in con.execute("SELECT * FROM _lidas LIMIT 0").description]
        cabecalho = con.execute("SELECT * FROM _lidas WHERE rowid = 0").fetchone() or ()
        titulos = ["" if v is None else str(v) for v in cabecalho]
        while titulos and not titulos[-1].strip():
            titulos.pop()
        if not titulos:
            raise ValueError(
                f"Nenhuma coluna na linha {spec.header_row} a partir da coluna "
                f"{col_letter(spec.start_col)}. Confira a linha e a coluna do cabeçalho."
            )
        nomes = _sanitize_unique(titulos, spec.start_col)
        fisicas = fisicas[: len(titulos)]
        datas = _expressoes_de_data(con, path, spec, fisicas, aba) if aba else {}
        select = ", ".join(
            f"""{datas.get(c, f'"{c}"')} AS "{n}\"""" for c, n in zip(fisicas, nomes)
        )
        # Só espaço também é vazio.
        cheia = " OR ".join(
            f"""regexp_matches("{c}", '[^ \\t\\r\\n\\x{{00A0}}]')""" for c in fisicas)
        con.execute(
            "CREATE OR REPLACE TEMP TABLE _vazias AS SELECT rowid AS n FROM _lidas "
            f"WHERE rowid > 0 AND NOT COALESCE({cheia}, false)"
        )
        con.execute(f'DROP TABLE IF EXISTS "{table}"')
        con.execute(
            f'CREATE TABLE "{table}" AS SELECT {select} FROM _lidas '
            "WHERE rowid > 0 AND rowid NOT IN (SELECT n FROM _vazias) ORDER BY rowid"
        )
        linhas = con.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0]  # type: ignore[index]
        ultima = con.execute(
            "SELECT max(rowid) FROM _lidas WHERE rowid NOT IN (SELECT n FROM _vazias)"
        ).fetchone()[0]  # type: ignore[index]
        meio = con.execute(
            "SELECT n FROM _vazias WHERE n < ? ORDER BY n", [ultima]).fetchall()
        # No CSV o leitor já pula linhas sem nada: a posição não é o número da linha.
        numeros = [] if leitor is _ler_csv else [spec.header_row + int(r[0]) for r in meio]
        return ResultadoIngestao(int(linhas), list(zip(titulos, nomes)), len(meio), numeros)
    finally:
        con.execute("DROP TABLE IF EXISTS temp._lidas")
        con.execute("DROP TABLE IF EXISTS temp._vazias")


# ---------------------------------------------------------------------- .xlsx
def _ler_xlsx(con: duckdb.DuckDBPyConnection, path: str, spec: IngestSpec) -> AbaXlsx:
    """Uma leitura só do arquivo, com o cabeçalho como primeira linha."""
    aba = AbaXlsx(path, spec.sheet)
    ultima_col = aba.ultima_coluna(spec.header_row)
    if ultima_col is None:
        ultima_col = spec.start_col + spec.max_scan_cols - 1
    cols = f"{col_letter(spec.start_col)}{spec.header_row}:{col_letter(max(ultima_col, spec.start_col))}"
    sheet = f", sheet='{_esc(spec.sheet)}'" if spec.sheet else ""

    def ler(fim: int) -> None:
        # stop_at_empty=false: uma linha em branco no meio não encerra a leitura.
        con.execute(
            "CREATE OR REPLACE TEMP TABLE _lidas AS SELECT * FROM "
            f"read_xlsx('{_esc(path)}', header=false, all_varchar=true, stop_at_empty=false, "
            f"range='{cols}{fim}'{sheet})"
        )

    declarada = aba.ultima_linha() or 0
    fim = _XLSX_MAX_ROW
    if declarada > spec.header_row:
        fim = min(declarada + _FOLGA, _XLSX_MAX_ROW)
    ler(fim)
    if fim < _XLSX_MAX_ROW:
        alem = " OR ".join(
            f'"{d[0]}" IS NOT NULL' for d in con.execute("SELECT * FROM _lidas LIMIT 0").description)
        row = con.execute(
            f"SELECT count(*) FROM _lidas WHERE rowid > ? AND ({alem})", [declarada - spec.header_row]
        ).fetchone()
        if row and row[0]:  # a planilha declara menos linhas do que tem
            ler(_XLSX_MAX_ROW)
    return aba


def _expressoes_de_data(
    con: duckdb.DuckDBPyConnection, path: str, spec: IngestSpec, fisicas: list[str], aba: AbaXlsx
) -> dict[str, str]:
    """{coluna: SQL que devolve a data em ISO} para as colunas que a planilha formata como data.

    O número sozinho não diz se é data (45992 também pode ser um código): vale o formato da
    primeira célula numérica da coluna.
    """
    num = 'TRY_CAST("{0}" AS DOUBLE)'
    sondas = con.execute("SELECT " + ", ".join(
        # Coluna com número negativo ou acima da maior data não é data: nem consulta.
        f"CASE WHEN min({n}) >= 0 AND max({n}) <= {_EXCEL_MAX_DATE} "
        f"THEN min(rowid) FILTER ({n} >= 1) END"
        for n in (num.format(c) for c in fisicas)
    ) + " FROM _lidas WHERE rowid > 0").fetchone() or ()

    epoch = "1904-01-01" if aba.epoca_1904 else "1899-12-30"
    out: dict[str, str] = {}
    achadas = [(i, spec.header_row + int(r)) for i, r in enumerate(sondas) if r is not None]
    formatos = aba.tem_formato_de_data([(linha, spec.start_col + i) for i, linha in achadas])
    for (i, linha), eh_data in zip(achadas, formatos):
        if eh_data is None:
            eh_data = _eh_data_pelo_duckdb(con, path, spec, linha, spec.start_col + i)
        if eh_data:
            c = fisicas[i]
            n = num.format(c)
            ts = f"(TIMESTAMP '{epoch}' + to_seconds(CAST(round({n} * 86400) AS BIGINT)))"
            out[c] = (
                f"CASE WHEN {n} >= 1 THEN "
                f"replace(strftime({ts}, '%Y-%m-%d %H:%M:%S'), ' 00:00:00', '') ELSE \"{c}\" END"
            )
    return out


def _eh_data_pelo_duckdb(
    con: duckdb.DuckDBPyConnection, path: str, spec: IngestSpec, linha: int, coluna: int
) -> bool:
    """Arquivo sem referências no XML: relê a célula e usa o tipo que o DuckDB deduz."""
    cel = f"{col_letter(coluna)}{linha}"
    sheet = f", sheet='{_esc(spec.sheet)}'" if spec.sheet else ""
    [tipo] = con.execute(
        f"DESCRIBE SELECT * FROM read_xlsx('{_esc(path)}', header=false, range='{cel}:{cel}'{sheet})"
    ).fetchall()
    return tipo[1] in ("DATE", "TIMESTAMP")


# ----------------------------------------------------------------- .csv / .txt
def _ler_csv(con: duckdb.DuckDBPyConnection, path: str, spec: IngestSpec) -> None:
    """`header_row` vira `skip` (linhas antes do cabeçalho); `start_col` recorta colunas."""
    reader = (
        f"read_csv('{_esc(path)}', header=false, all_varchar=true, skip={spec.header_row - 1}, "
        f"auto_detect=true, null_padding=true, ignore_errors=false)"
    )
    cols = [d[0] for d in con.execute(f"SELECT * FROM {reader} LIMIT 0").description]
    sel = ", ".join(f'"{c}"' for c in cols[spec.start_col - 1 :])
    if not sel:
        raise ValueError(f"nenhuma coluna a partir da coluna {spec.start_col} em {path}")
    con.execute(f"CREATE OR REPLACE TEMP TABLE _lidas AS SELECT {sel} FROM {reader}")


# --------------------------------------------------------------- .xlsb / .xls
def _ler_calamine(con: duckdb.DuckDBPyConnection, path: str, spec: IngestSpec) -> None:
    """Todos os valores como texto; o calamine já devolve as datas prontas."""
    import pyarrow as pa
    import python_calamine as pc

    wb = pc.load_workbook(path)
    sheet = wb.get_sheet_by_name(spec.sheet) if spec.sheet else wb.get_sheet_by_index(0)
    # Sem isto as linhas vazias do começo somem e o cabeçalho muda de lugar.
    data = sheet.to_python(skip_empty_area=False)[spec.header_row - 1 :]
    if not data:
        raise ValueError(f"A planilha termina antes da linha {spec.header_row}.")
    n_cols = max(len(data[0]) - (spec.start_col - 1), 0)
    if not n_cols:
        raise ValueError(f"nenhuma coluna a partir da coluna {spec.start_col} em {path}")
    ini = spec.start_col - 1
    con.register("_ingest_arrow", pa.table({
        f"c{i}": pa.array(
            [_cell_str(row[ini + i]) if ini + i < len(row) else None for row in data], pa.string())
        for i in range(n_cols)
    }))
    con.execute("CREATE OR REPLACE TEMP TABLE _lidas AS SELECT * FROM _ingest_arrow")
    con.unregister("_ingest_arrow")


def _cell_str(value: object) -> str | None:
    """Converte célula do calamine em texto; vazia é NULL, como nos outros leitores."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else repr(value)
    return str(value)


def _sanitize_unique(names: list[str], start_col: int) -> list[str]:
    """Sanitiza (fiel à v1) com desduplicação por sufixo _2, _3…"""
    out: list[str] = []
    seen: dict[str, int] = {}
    for i, name in enumerate(names):
        base = sanitize_column_name(name, (start_col - 1) + i)
        if base in seen:
            seen[base] += 1
            base = f"{base}_{seen[base]}"
        else:
            seen[base] = 1
        out.append(base)
    return out


def _esc(path: str) -> str:
    """Escapa aspa simples em caminho para interpolar em SQL literal."""
    return path.replace("'", "''")
