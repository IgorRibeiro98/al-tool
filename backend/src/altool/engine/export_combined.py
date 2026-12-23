"""Exportação robusta do resultado de conciliação — ZIP Base_A/Base_B/Base_Comparativo.

Recupera a **principal entrega ao usuário** da v1 (`ConciliacaoExportService.ts`), perdida
no dump cru da v2 (`export.py`). São três planilhas estilizadas, empacotadas num ZIP:

- **Base_A.xlsx** — todas as linhas da Base A (colunas na ordem/cabeçalhos originais) +
  colunas `CHAVE_n` + `status`/`chave`/`grupo`.
- **Base_B.xlsx** — idem para a Base B.
- **Base_Comparativo.xlsx** — as linhas de A **empilhadas sobre** as de B, usando as
  **colunas da Base A como esquema** (a B é mapeada nelas coluna-a-coluna). É a planilha
  que o usuário descreve: "A e B uma em cima da outra, priorizando as colunas de A".

Fidelidade à v1:
  - header estilizado (fundo azul p/ A `#3C78D8`, cinza p/ B `#78909C`, fonte branca bold);
  - zebra por base (A em `#E8F0FE`, B em branco) — no comparativo, A e B mantêm sua cor;
  - colunas monetárias (flag `is_monetary`) escritas como número com formato BR `#,##0.00`;
  - datas ISO/BR reformatadas para `dd/mm/aaaa`; vazios de coluna não-monetária → `"NULL"`.

Reconstrução do dado (v2): cada linha do `conciliacao_result` é nível-linha com `origem`
A/B e `row_id` = `rowid` da tabela base — o mesmo join que o engine usa para enriquecer o
resultado. Aqui juntamos de volta a linha base completa (todas as colunas originais).

Streaming: xlsxwriter em `constant_memory` + `fetchmany` — escreve centenas de milhares de
linhas sem estourar RAM (mesma estratégia do `export_resultado_xlsx`).
"""

from __future__ import annotations

import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

import duckdb

from .sql_valores import usa_ponto_milhar, valor_sql

# Cores (v1 ConciliacaoExportService.ts:55-65), sem o alfa ARGB.
HEADER_A = "#3C78D8"
HEADER_B = "#78909C"
ROW_A = "#E8F0FE"
ROW_B = "#FFFFFF"
MONEY_FMT = "#,##0.00"

_FETCH_CHUNK = 20_000

# Coerção de data em SQL (port das regex de ConciliacaoExportService.ts): datas ISO
# (YYYY-MM-DD[T…]) viram dd/mm/aaaa. Empurrada para o DuckDB (vetorizado, em C++) em vez de
# regex por célula em Python — o gargalo do export em escala real (429k×73).
_ISO_FULL = r"\d{4}-\d{2}-\d{2}([T\s]\d{2}:\d{2}:\d{2}(\.\d+)?Z?)?"
_ISO_HEAD = r"^(\d{4})-(\d{2})-(\d{2}).*$"

# Colunas finais (após as colunas da base e as CHAVE_n), fiéis à v1.
_EXTRA_HEADERS = ("status", "chave", "grupo")

# Planilhas selecionáveis (o usuário escolhe o que exportar). Comparativo é a entrega
# principal; Base_A/Base_B são pesadas (bases fiscais grandes) e opcionais.
SHEET_A = "base_a"
SHEET_B = "base_b"
SHEET_COMBINED = "comparativo"
ALL_SHEETS = (SHEET_A, SHEET_B, SHEET_COMBINED)

ProgressCb = Callable[[str, float], None]


def normalize_sheets(sheets: Sequence[str] | None) -> list[str]:
    """Valida/ordena a seleção de planilhas; vazio/None → todas (compat. com a v1)."""
    if not sheets:
        return list(ALL_SHEETS)
    wanted = {str(s).strip().lower() for s in sheets}
    sel = [s for s in ALL_SHEETS if s in wanted]
    return sel or list(ALL_SHEETS)


@dataclass(frozen=True)
class SheetColumn:
    sqlite_name: str
    header: str
    is_monetary: bool


@dataclass(frozen=True)
class BaseSheetMeta:
    """Metadados de uma base para a planilha (ordem/cabeçalhos/monetário originais)."""

    table: str
    columns: Sequence[SheetColumn]


def export_zip(
    con: duckdb.DuckDBPyConnection,
    out_path: str,
    *,
    result_table: str,
    meta_a: BaseSheetMeta,
    meta_b: BaseSheetMeta,
    key_ids: Sequence[str],
    mapping_pairs: Sequence[tuple[str, str]] = (),
    sheets: Sequence[str] | None = None,
    progress: ProgressCb | None = None,
) -> str:
    """Gera o ZIP com as planilhas selecionadas em `out_path`. Retorna `out_path`.

    `sheets`: quais planilhas gerar (subconjunto de `ALL_SHEETS`); None/vazio → todas.
    Gerar só o Comparativo é ~3x mais rápido numa base fiscal grande (evita reescrever a
    Base_B inteira). `key_ids`: nomes das colunas CHAVE_n no `result_table`. `mapping_pairs`:
    [(coluna_A, coluna_B)] extras do mapeamento (além das colunas de mesmo nome), para
    posicionar B sob o esquema de A no comparativo.
    """
    sel = normalize_sheets(sheets)

    def report(code: str, pct: float) -> None:
        if progress:
            progress(code, pct)

    # (chave de seleção, nome no ZIP, código de progresso, builder) na ordem canônica.
    plan: list[tuple[str, str, str, Callable[[str], None]]] = [
        (SHEET_A, "Base_A.xlsx", "A", lambda p: _build_base_sheet(
            con, p, meta=meta_a, result_table=result_table, side="A",
            key_ids=key_ids, header_color=HEADER_A, row_color=ROW_A)),
        (SHEET_B, "Base_B.xlsx", "B", lambda p: _build_base_sheet(
            con, p, meta=meta_b, result_table=result_table, side="B",
            key_ids=key_ids, header_color=HEADER_B, row_color=ROW_B)),
        (SHEET_COMBINED, "Base_Comparativo.xlsx", "COMBINED", lambda p: _build_combined_sheet(
            con, p, meta_a=meta_a, meta_b=meta_b, result_table=result_table,
            key_ids=key_ids, mapping_pairs=mapping_pairs)),
    ]
    steps = [item for item in plan if item[0] in sel]

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="altool_export_") as tmp:
        built: list[tuple[str, str]] = []
        for i, (_key, arcname, code, build) in enumerate(steps):
            # Progresso proporcional ao nº de planilhas selecionadas (0→90% construindo).
            report(f"EXPORT_BUILDING_{code}", round(5 + 85 * i / len(steps)))
            path = str(Path(tmp) / arcname)
            build(path)
            built.append((arcname, path))
            report(f"EXPORT_BUILT_{code}", round(5 + 85 * (i + 1) / len(steps)))

        with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for arcname, path in built:
                zf.write(path, arcname)
        report("EXPORT_ZIPPED", 95)
    return out_path


# ---------------------------------------------------------------- planilha base
def _build_base_sheet(
    con: duckdb.DuckDBPyConnection, out_path: str, *, meta: BaseSheetMeta,
    result_table: str, side: str, key_ids: Sequence[str],
    header_color: str, row_color: str,
) -> int:
    """Escreve Base_A.xlsx ou Base_B.xlsx (uma linha por linha da base, com resultado)."""
    import xlsxwriter

    headers = [c.header for c in meta.columns] + _key_headers(key_ids) + list(_EXTRA_HEADERS)
    money_idx = {i for i, c in enumerate(meta.columns) if c.is_monetary}

    wb = xlsxwriter.Workbook(out_path, {"constant_memory": True})
    wb.use_zip64()  # bases fiscais (100k+ linhas) estouram o zip padrão do .xlsx
    try:
        ws = wb.add_worksheet(f"Base_{side}")
        fmts = _make_formats(wb, header_color, row_color)
        for col, name in enumerate(headers):
            ws.write(0, col, name, fmts["header"])

        sql = _base_select_sql(con, meta, result_table, side, key_ids)
        return _stream_rows(con, sql, ws, money_idx=money_idx,
                            row_fmt=fmts["text"], money_fmt=fmts["money"])
    finally:
        wb.close()


# ------------------------------------------------------------- planilha comparativa
def _build_combined_sheet(
    con: duckdb.DuckDBPyConnection, out_path: str, *, meta_a: BaseSheetMeta,
    meta_b: BaseSheetMeta, result_table: str, key_ids: Sequence[str],
    mapping_pairs: Sequence[tuple[str, str]],
) -> int:
    """Comparativo: linhas de A (colunas de A) empilhadas sobre linhas de B (mapeadas em A).

    O esquema de colunas é o da Base A; os índices monetários também (aplicados a ambos os
    lados). A cada linha de B, cada coluna de A é preenchida com a coluna de B mapeada (mesmo
    nome ou par do mapeamento), ou vazio quando não há correspondência.
    """
    import xlsxwriter

    headers = [c.header for c in meta_a.columns] + _key_headers(key_ids) + list(_EXTRA_HEADERS)
    money_idx = {i for i, c in enumerate(meta_a.columns) if c.is_monetary}
    mapping = _build_mapping(meta_a, meta_b, mapping_pairs)

    wb = xlsxwriter.Workbook(out_path, {"constant_memory": True})
    wb.use_zip64()  # comparativo (A+B) estoura o zip padrão do .xlsx em escala real
    try:
        ws = wb.add_worksheet("Resultado")
        fmts_a = _make_formats(wb, HEADER_A, ROW_A)
        fmts_b = _make_formats(wb, HEADER_A, ROW_B)  # header sempre azul (esquema de A)
        for col, name in enumerate(headers):
            ws.write(0, col, name, fmts_a["header"])

        # Linhas de A primeiro (colunas próprias), depois linhas de B (mapeadas em A).
        sql_a = _base_select_sql(con, meta_a, result_table, "A", key_ids)
        written = _stream_rows(con, sql_a, ws, money_idx=money_idx,
                               row_fmt=fmts_a["text"], money_fmt=fmts_a["money"], start_row=1)

        sql_b = _combined_b_select_sql(con, meta_a, meta_b, mapping, result_table, key_ids)
        written += _stream_rows(con, sql_b, ws, money_idx=money_idx,
                                row_fmt=fmts_b["text"], money_fmt=fmts_b["money"],
                                start_row=written + 1)
        return written
    finally:
        wb.close()


# ------------------------------------------------------------------ SQL builders
def _base_select_sql(
    con: duckdb.DuckDBPyConnection, meta: BaseSheetMeta, result_table: str, side: str, key_ids: Sequence[str]
) -> str:
    """SELECT das colunas da base (monetárias já como número) + CHAVE_n/status/chave/grupo."""
    base_cols = ", ".join(_col_expr(con, meta.table, c) for c in meta.columns)
    return _wrap_result_join(base_cols, meta.table, result_table, side, key_ids)


def _combined_b_select_sql(
    con: duckdb.DuckDBPyConnection, meta_a: BaseSheetMeta, meta_b: BaseSheetMeta, mapping: dict[str, str],
    result_table: str, key_ids: Sequence[str],
) -> str:
    """SELECT das linhas de B posicionadas sob o esquema de A (coluna a coluna)."""
    b_types = {c.sqlite_name: c for c in meta_b.columns}
    exprs: list[str] = []
    for a_col in meta_a.columns:
        mapped = mapping.get(a_col.sqlite_name)
        if mapped and mapped in b_types:
            # Usa o flag monetário de A (esquema do comparativo), mas a coluna de B.
            exprs.append(_col_expr(
                con, meta_b.table, SheetColumn(mapped, a_col.header, a_col.is_monetary)))
        elif a_col.is_monetary:
            exprs.append("0.0")
        else:
            exprs.append("'NULL'")  # coluna de A ausente em B → literal "NULL" (fiel à v1)
    return _wrap_result_join(", ".join(exprs), meta_b.table, result_table, "B", key_ids)


def _wrap_result_join(
    base_cols: str, base_table: str, result_table: str, side: str, key_ids: Sequence[str]
) -> str:
    """Junta as colunas base às do resultado (por rowid), ordenado por rowid da base."""
    key_cols = "".join(f', r."{k}"' for k in key_ids)
    return (
        f"SELECT {base_cols}{key_cols}, r.status, r.key_id, r.grupo "
        f'FROM "{base_table}" b '
        f'LEFT JOIN "{result_table}" r ON r.origem = \'{side}\' AND r.row_id = b.rowid '
        f"ORDER BY b.rowid"
    )


def _col_expr(con: duckdb.DuckDBPyConnection, table: str, col: SheetColumn) -> str:
    """Expressão SQL de uma coluna base, com a coerção feita no DuckDB (vetorizado).

    - Monetária → o mesmo número que o motor usa no cálculo (vazio/ilegível → 0).
    - Texto → vazio/NULL vira `'NULL'`; data ISO vira `dd/mm/aaaa`; senão o valor cru.

    Fazer isso em SQL (em vez de regex por célula em Python) é o que destrava o export em
    escala real — era o gargalo dominante nas bases fiscais.
    """
    ref = f'b."{col.sqlite_name}"'
    if col.is_monetary:
        pm = usa_ponto_milhar(con, table, col.sqlite_name)
        return f"COALESCE({valor_sql(ref, ponto_milhar=pm)}, 0.0)"
    return (
        f"CASE WHEN {ref} IS NULL OR {ref} = '' THEN 'NULL' "
        f"WHEN regexp_full_match(trim({ref}), '{_ISO_FULL}') "
        f"THEN regexp_replace(trim({ref}), '{_ISO_HEAD}', '\\3/\\2/\\1') "
        f"ELSE {ref} END"
    )


# --------------------------------------------------------------------- streaming
def _stream_rows(
    con: duckdb.DuckDBPyConnection, sql: str, ws: object, *,
    money_idx: set[int], row_fmt: object, money_fmt: object, start_row: int = 1,
) -> int:
    """Escreve o resultado de `sql` a partir de `start_row`. Retorna nº de linhas escritas.

    A coerção (monetário/data/NULL) já vem pronta do SQL. A cor de fundo é aplicada UMA vez
    por linha via `set_row` (herdada pelas células sem formato próprio) — bem mais barato que
    carimbar um formato em cada célula; só as colunas monetárias levam formato explícito
    (fundo + número BR). Nenhuma regex, nenhuma coerção em Python no caminho quente.
    """
    cur = con.execute(sql)
    write = ws.write  # type: ignore[attr-defined]
    set_row = ws.set_row  # type: ignore[attr-defined]
    row = start_row
    while True:
        batch = cur.fetchmany(_FETCH_CHUNK)
        if not batch:
            break
        for record in batch:
            set_row(row, None, row_fmt)
            col = 0
            for value in record:
                if col in money_idx:
                    write(row, col, value, money_fmt)
                else:
                    write(row, col, value)
                col += 1
            row += 1
    return row - start_row


# ---------------------------------------------------------------------- helpers
def _make_formats(wb: object, header_color: str, row_color: str) -> dict[str, object]:
    """Formatos xlsxwriter: header estilizado + texto/monetário com a cor de zebra."""
    return {
        "header": wb.add_format({  # type: ignore[attr-defined]
            "bold": True, "font_color": "#FFFFFF", "bg_color": header_color,
            "align": "center", "valign": "vcenter",
        }),
        "text": wb.add_format({"bg_color": row_color}),  # type: ignore[attr-defined]
        "money": wb.add_format({"bg_color": row_color, "num_format": MONEY_FMT}),  # type: ignore[attr-defined]
    }


def _key_headers(key_ids: Sequence[str]) -> list[str]:
    """CHAVE_1 → 'CHAVE 1' (fiel a buildKeyHeaders da v1)."""
    return [k.replace("_", " ") for k in key_ids]


def _build_mapping(
    meta_a: BaseSheetMeta, meta_b: BaseSheetMeta, pairs: Sequence[tuple[str, str]]
) -> dict[str, str]:
    """Mapeia coluna_A → coluna_B: mesmo nome por padrão + pares extras do mapeamento."""
    b_cols = {c.sqlite_name for c in meta_b.columns}
    a_cols = {c.sqlite_name for c in meta_a.columns}
    mapping = {c.sqlite_name: c.sqlite_name for c in meta_a.columns if c.sqlite_name in b_cols}
    for col_a, col_b in pairs:
        if col_a in a_cols and col_b in b_cols:
            mapping[col_a] = col_b
    return mapping
