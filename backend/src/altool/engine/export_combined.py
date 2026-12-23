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
  - datas ISO/BR reformatadas para `dd/mm/aaaa`; vazios de coluna não-monetária → `"NULL"`.

Valores (requisito da ata):
  - a coluna de valor e as monetárias são números, `#,##0.00`; o que não é número sai como veio;
  - a coluna de valor da Base B sai com o sinal que faz a soma do Comparativo ser a diferença
    A − B: × −1 com "Inverter" desligado, original com ele ligado.

O Excel aceita 1.048.576 linhas por aba: acima disso, o arquivo continua em outra.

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
from typing import Any, Callable, Sequence

import duckdb

from ..domain.chaves import rotulo_chave
from ..domain.constants import CHAVE_ESTORNO
from .sql_valores import ilegivel_sql, usa_ponto_milhar, valor_sql

# Cores (v1 ConciliacaoExportService.ts:55-65), sem o alfa ARGB.
HEADER_A = "#3C78D8"
HEADER_B = "#78909C"
ROW_A = "#E8F0FE"
ROW_B = "#FFFFFF"
MONEY_FMT = "#,##0.00"

_FETCH_CHUNK = 20_000
MAX_LINHAS_ABA = 1_048_575  # sem o cabeçalho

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
    coluna_valor: str | None = None  # sempre número; na Base B, com o sinal da diferença


def export_zip(
    con: duckdb.DuckDBPyConnection,
    out_path: str,
    *,
    result_table: str,
    meta_a: BaseSheetMeta | None,
    meta_b: BaseSheetMeta | None,
    key_ids: Sequence[str],
    mapping_pairs: Sequence[tuple[str, str]] = (),
    sheets: Sequence[str] | None = None,
    inverter: bool = False,
    progress: ProgressCb | None = None,
) -> str:
    """Gera o ZIP com as planilhas selecionadas em `out_path`. Retorna `out_path`.

    `sheets`: quais planilhas gerar (subconjunto de `ALL_SHEETS`); None/vazio → todas.
    Gerar só o Comparativo é ~3x mais rápido numa base fiscal grande (evita reescrever a
    Base_B inteira). `key_ids`: nomes das colunas CHAVE_n no `result_table`. `mapping_pairs`:
    [(coluna_A, coluna_B)] além das colunas de mesmo nome, para posicionar B sob o esquema de A
    no comparativo; numa coluna de A repetida, vale o primeiro par.
    """
    sel = normalize_sheets(sheets)

    def report(code: str, pct: float) -> None:
        if progress:
            progress(code, pct)

    neg_b = not inverter
    # (seleção, nome no ZIP, código de progresso, aba, cor do cabeçalho, blocos) na ordem canônica.
    plan: list[tuple[str, str, str, str, str, list[_Bloco]]] = []
    if meta_a:
        a = (meta_a, _base_select(con, meta_a, "A", key_ids, result_table), ROW_A)
        plan.append((SHEET_A, "Base_A.xlsx", "A", "Base_A", HEADER_A, [a]))
    if meta_b:
        b = (meta_b, _base_select(con, meta_b, "B", key_ids, result_table, negar=neg_b), ROW_B)
        plan.append((SHEET_B, "Base_B.xlsx", "B", "Base_B", HEADER_B, [b]))
    if meta_a and meta_b:
        b_em_a = (meta_a, _combined_b_select(
            con, meta_a, meta_b, _build_mapping(meta_a, meta_b, mapping_pairs), key_ids,
            result_table, negar=neg_b), ROW_B)
        plan.append((SHEET_COMBINED, "Base_Comparativo.xlsx", "COMBINED", "Resultado", HEADER_A,
                     [a, b_em_a]))
    steps = [item for item in plan if item[0] in sel]

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="altool_export_") as tmp:
        built: list[tuple[str, str]] = []
        for i, (_key, arcname, code, aba, cor, blocos) in enumerate(steps):
            # Progresso proporcional ao nº de planilhas selecionadas (0→90% construindo).
            report(f"EXPORT_BUILDING_{code}", round(5 + 85 * i / len(steps)))
            path = str(Path(tmp) / arcname)
            _escrever(con, path, aba, blocos, key_ids, cor)
            built.append((arcname, path))
            report(f"EXPORT_BUILT_{code}", round(5 + 85 * (i + 1) / len(steps)))

        with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for arcname, path in built:
                zf.write(path, arcname)
        report("EXPORT_ZIPPED", 95)
    return out_path


# ------------------------------------------------------------------ SQL
@dataclass(frozen=True)
class _Select:
    """SELECT de um bloco. `numeros`: posições numéricas. `textos`: {posição numérica: posição,
    no fim da linha, do texto original} para as colunas com algum valor ilegível."""

    sql: str
    numeros: frozenset[int]
    textos: dict[int, int]


_Bloco = tuple[BaseSheetMeta, _Select, str]  # (colunas, linhas, cor)


def _base_select(
    con: duckdb.DuckDBPyConnection, meta: BaseSheetMeta, side: str, key_ids: Sequence[str],
    result_table: str, *, negar: bool = False,
) -> _Select:
    """As colunas da base + CHAVE_n/status/chave/grupo."""
    cols = [(c.sqlite_name, _numerica(meta, c), negar and c.sqlite_name == meta.coluna_valor)
            for c in meta.columns]
    return _montar(con, meta.table, cols, side, key_ids, result_table)


def _combined_b_select(
    con: duckdb.DuckDBPyConnection, meta_a: BaseSheetMeta, meta_b: BaseSheetMeta,
    mapping: dict[str, str], key_ids: Sequence[str], result_table: str, *, negar: bool,
) -> _Select:
    """As linhas de B sob o esquema de A; o formato de cada coluna é o de A."""
    cols: list[tuple[str | None, bool, bool]] = [
        (mapping.get(c.sqlite_name), _numerica(meta_a, c),
         negar and c.sqlite_name == meta_a.coluna_valor)
        for c in meta_a.columns
    ]
    return _montar(con, meta_b.table, cols, "B", key_ids, result_table)


def _numerica(meta: BaseSheetMeta, col: SheetColumn) -> bool:
    return col.is_monetary or col.sqlite_name == meta.coluna_valor


def _montar(
    con: duckdb.DuckDBPyConnection, table: str, cols: Sequence[tuple[str | None, bool, bool]],
    side: str, key_ids: Sequence[str], result_table: str,
) -> _Select:
    """`cols`: (coluna da tabela ou None se não há, é número, troca o sinal)."""
    milhar = {c: usa_ponto_milhar(con, table, c) for c, num, _ in cols if c and num}
    ilegiveis = _com_ilegivel(con, table, milhar)
    exprs: list[str] = []
    for c, num, negar in cols:
        if c is None:
            exprs.append("0.0" if num else "'NULL'")
        elif num:
            v = f"COALESCE({valor_sql(_ref(c), ponto_milhar=milhar[c])}, 0.0)"
            exprs.append(f"(0.0 - {v})" if negar else v)
        else:
            exprs.append(_texto_sql(_ref(c)))
    exprs += [f"COALESCE(r.\"{k}\", 'NULL')" for k in key_ids]
    rotulos = "".join(f"WHEN '{k}' THEN '{rotulo_chave(k)}' " for k in key_ids)
    exprs += [
        "COALESCE(r.status, 'NULL')",
        f"CASE r.key_id {rotulos}WHEN '{CHAVE_ESTORNO}' THEN '{CHAVE_ESTORNO}' ELSE 'NULL' END",
        "COALESCE(r.grupo, 'NULL')",
    ]
    textos: dict[int, int] = {}
    for i, (c, num, _) in enumerate(cols):
        if c and num and c in ilegiveis:
            textos[i] = len(exprs)
            exprs.append(f"CASE WHEN {ilegivel_sql(_ref(c), ponto_milhar=milhar[c])} "
                         f"THEN {_ref(c)} END")
    return _Select(
        f"SELECT {', '.join(exprs)} "
        f'FROM "{table}" b '
        f"LEFT JOIN \"{result_table}\" r ON r.origem = '{side}' AND r.row_id = b.rowid "
        "ORDER BY b.rowid",
        frozenset(i for i, (_, num, _n) in enumerate(cols) if num), textos)


def _ref(coluna: str) -> str:
    return f'b."{coluna}"'


def _com_ilegivel(
    con: duckdb.DuckDBPyConnection, table: str, milhar: dict[str, bool]
) -> set[str]:
    if not milhar:
        return set()
    row = con.execute("SELECT " + ", ".join(
        f"bool_or({ilegivel_sql(_ref(c), ponto_milhar=pm)})" for c, pm in milhar.items()
    ) + f' FROM "{table}" b').fetchone() or ()
    return {c for c, tem in zip(milhar, row) if tem}


def _texto_sql(ref: str) -> str:
    """Vazio vira "NULL"; data ISO vira dd/mm/aaaa; o resto sai como veio.

    Em SQL, e não por célula em Python: era o gargalo do export nas bases fiscais.
    """
    return (
        f"CASE WHEN {ref} IS NULL OR {ref} = '' THEN 'NULL' "
        f"WHEN regexp_full_match(trim({ref}), '{_ISO_FULL}') "
        f"THEN regexp_replace(trim({ref}), '{_ISO_HEAD}', '\\3/\\2/\\1') "
        f"ELSE {ref} END"
    )


# --------------------------------------------------------------------- escrita
def _escrever(
    con: duckdb.DuckDBPyConnection, path: str, aba: str,
    blocos: Sequence[_Bloco], key_ids: Sequence[str], cor: str,
) -> None:
    """Uma planilha com os blocos (metadados, SELECT, cor da linha) empilhados."""
    import xlsxwriter

    titulos = [*(c.header for c in blocos[0][0].columns), *map(rotulo_chave, key_ids),
               *_EXTRA_HEADERS]
    wb = xlsxwriter.Workbook(path, {"constant_memory": True})
    wb.use_zip64()  # bases fiscais (100k+ linhas) estouram o zip padrão do .xlsx
    try:
        abas = _Abas(wb, aba, titulos, cor)
        for _meta, select, cor_linha in blocos:
            _escrever_bloco(con, select, abas, {
                "text": wb.add_format({"bg_color": cor_linha}),
                "money": wb.add_format({"bg_color": cor_linha, "num_format": MONEY_FMT}),
            })
    finally:
        wb.close()


class _Abas:
    """A aba atual e a próxima linha livre; abre outra quando a atual enche."""

    def __init__(self, wb: Any, nome: str, titulos: Sequence[str], cor: str) -> None:
        self._wb, self._nome, self._titulos = wb, nome, titulos
        self._cabecalho = wb.add_format({
            "bold": True, "font_color": "#FFFFFF", "bg_color": cor,
            "align": "center", "valign": "vcenter"})
        self._n = 0
        self.nova()

    def nova(self) -> None:
        self._n += 1
        self.ws = self._wb.add_worksheet(self._nome if self._n == 1 else f"{self._nome} ({self._n})")
        for col, titulo in enumerate(self._titulos):
            self.ws.write_string(0, col, titulo, self._cabecalho)
        self.linha = 1

    @property
    def livres(self) -> int:
        return MAX_LINHAS_ABA + 1 - self.linha


def _escrever_bloco(
    con: duckdb.DuckDBPyConnection, select: _Select, abas: _Abas, fmts: dict[str, Any]
) -> None:
    """A cor vai uma vez por linha (`set_row`), herdada pelas células sem formato próprio.

    `write_string` nos textos: `=1+1` não vira fórmula e nota não perde zeros.
    """
    cur = con.execute(select.sql)
    numeros, textos = select.numeros, select.textos
    n_cols = len(cur.description) - len(textos)
    texto, valor = fmts["text"], fmts["money"]
    while lote := cur.fetchmany(_FETCH_CHUNK):
        feitos = 0
        while feitos < len(lote):
            if not abas.livres:
                abas.nova()
            ws, linha = abas.ws, abas.linha
            write_number, write_string, set_row = ws.write_number, ws.write_string, ws.set_row
            parte = lote[feitos:feitos + abas.livres]
            for registro in parte:
                set_row(linha, None, texto)
                for col in range(n_cols):
                    if col not in numeros:
                        write_string(linha, col, registro[col])
                    elif col in textos and registro[textos[col]] is not None:
                        write_string(linha, col, registro[textos[col]])
                    else:
                        write_number(linha, col, registro[col], valor)
                linha += 1
            abas.linha = linha
            feitos += len(parte)


# ---------------------------------------------------------------------- helpers
def _build_mapping(
    meta_a: BaseSheetMeta, meta_b: BaseSheetMeta, pairs: Sequence[tuple[str, str]]
) -> dict[str, str]:
    """{coluna de A: coluna de B}. A de valor é sempre a conciliada; depois `pairs`; depois as
    de mesmo nome."""
    b_cols = {c.sqlite_name for c in meta_b.columns}
    mapping = {c.sqlite_name: c.sqlite_name for c in meta_a.columns if c.sqlite_name in b_cols}
    valor = [(meta_a.coluna_valor, meta_b.coluna_valor)]
    for col_a, col_b in [*reversed(pairs), *valor]:
        if col_a and col_b in b_cols:
            mapping[col_a] = col_b
    return mapping
