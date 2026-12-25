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
  - a coluna de valor sai como veio, nas duas bases: é a que o contador mostra ao cliente;
  - a `Inverter` sai do valor conciliado, com o sinal que faz a soma do Comparativo ser a
    diferença A − B: na Base B, × −1 com "Inverter o sinal" desligado, original com ele ligado.

O Excel aceita 1.048.576 linhas por aba: acima disso, o arquivo continua em outra.

Reconstrução do dado (v2): cada linha do `conciliacao_result` é nível-linha com `origem`
A/B e `row_id` = `rowid` da tabela base — o mesmo join que o engine usa para enriquecer o
resultado. Aqui juntamos de volta a linha base completa (todas as colunas originais).

A escrita é em lotes, com o XML montado pelo DuckDB (`xlsx_escrita.py`).
"""

from __future__ import annotations

import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

import duckdb

from ..domain.chaves import rotulo_chave
from ..domain.constants import CHAVE_ESTORNO
from .sql_valores import ilegivel_sql, usa_ponto_milhar, valor_sql
from .xlsx_escrita import Bloco, Celula, gravar_xlsx

# Cores (v1 ConciliacaoExportService.ts:55-65), sem o alfa ARGB.
HEADER_A = "#3C78D8"
HEADER_B = "#78909C"
ROW_A = "#E8F0FE"
ROW_B = "#FFFFFF"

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
    coluna_valor: str | None = None  # a conciliada: sempre número, com o sinal original
    # Sai de `coluna_valor`, com o sinal da diferença: não precisa existir em `table`. None sem
    # conciliação (só estorno ou só cancelamento): a `Inverter` da base sai como as outras.
    coluna_inverter: str | None = None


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
    # (seleção, nome no ZIP, código de progresso, aba, cor do cabeçalho, títulos de, blocos) na ordem canônica.
    plan: list[tuple[str, str, str, str, str, BaseSheetMeta, list[Bloco]]] = []
    if meta_a:
        a = _base_select(con, meta_a, "A", key_ids, result_table, cor=ROW_A)
        plan.append((SHEET_A, "Base_A.xlsx", "A", "Base_A", HEADER_A, meta_a, [a]))
    if meta_b:
        b = _base_select(con, meta_b, "B", key_ids, result_table, cor=ROW_B, negar=neg_b)
        plan.append((SHEET_B, "Base_B.xlsx", "B", "Base_B", HEADER_B, meta_b, [b]))
    if meta_a and meta_b:
        b_em_a = _combined_b_select(
            con, meta_a, meta_b, _build_mapping(meta_a, meta_b, mapping_pairs), key_ids,
            result_table, cor=ROW_B, negar=neg_b)
        plan.append((SHEET_COMBINED, "Base_Comparativo.xlsx", "COMBINED", "Resultado", HEADER_A,
                     meta_a, [a, b_em_a]))
    steps = [item for item in plan if item[0] in sel]

    with tempfile.TemporaryDirectory(prefix="altool_export_") as tmp:
        built: list[tuple[str, str]] = []
        for i, (_key, arcname, code, aba, cor, meta, blocos) in enumerate(steps):
            # Progresso proporcional ao nº de planilhas selecionadas (0→90% construindo).
            report(f"EXPORT_BUILDING_{code}", round(5 + 85 * i / len(steps)))
            path = str(Path(tmp) / arcname)
            gravar_xlsx(
                con, path, aba=aba, cor_cabecalho=cor, blocos=blocos,
                titulos=[*(c.header for c in meta.columns), *map(rotulo_chave, key_ids),
                         *_EXTRA_HEADERS])
            built.append((arcname, path))
            report(f"EXPORT_BUILT_{code}", round(5 + 85 * (i + 1) / len(steps)))

        # O XML repete tanto que compactar o .xlsx de novo, no nível mais rápido, corta o tamanho.
        # Só agora: a limpeza de arquivos tira pasta vazia, e montar as planilhas demora.
        Path(out_path).parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
            for arcname, path in built:
                zf.write(path, arcname)
        report("EXPORT_ZIPPED", 95)
    return out_path


# ------------------------------------------------------------------ SQL
def _base_select(
    con: duckdb.DuckDBPyConnection, meta: BaseSheetMeta, side: str, key_ids: Sequence[str],
    result_table: str, *, cor: str, negar: bool = False,
) -> Bloco:
    """As colunas da base + CHAVE_n/status/chave/grupo."""
    cols: list[tuple[str | None, bool, bool]] = [
        (meta.coluna_valor, True, negar) if _e_a_inverter(meta, c)
        else (c.sqlite_name, _numerica(meta, c), False)
        for c in meta.columns
    ]
    return _montar(con, meta.table, cols, side, key_ids, result_table, cor)


def _combined_b_select(
    con: duckdb.DuckDBPyConnection, meta_a: BaseSheetMeta, meta_b: BaseSheetMeta,
    mapping: dict[str, str], key_ids: Sequence[str], result_table: str, *, cor: str, negar: bool,
) -> Bloco:
    """As linhas de B sob o esquema de A; o formato de cada coluna é o de A."""
    cols: list[tuple[str | None, bool, bool]] = [
        (meta_b.coluna_valor, True, negar) if _e_a_inverter(meta_a, c)
        else (mapping.get(c.sqlite_name), _numerica(meta_a, c), False)
        for c in meta_a.columns
    ]
    return _montar(con, meta_b.table, cols, "B", key_ids, result_table, cor)


def _e_a_inverter(meta: BaseSheetMeta, col: SheetColumn) -> bool:
    return col.sqlite_name == meta.coluna_inverter


def _numerica(meta: BaseSheetMeta, col: SheetColumn) -> bool:
    return col.is_monetary or col.sqlite_name == meta.coluna_valor


def _montar(
    con: duckdb.DuckDBPyConnection, table: str, cols: Sequence[tuple[str | None, bool, bool]],
    side: str, key_ids: Sequence[str], result_table: str, cor: str,
) -> Bloco:
    """`cols`: (coluna da tabela ou None se não há, é número, troca o sinal)."""
    milhar = {c: usa_ponto_milhar(con, table, c) for c, num, _ in cols if c and num}
    ilegiveis = _com_ilegivel(con, table, milhar)
    celulas: list[Celula] = []
    for c, num, negar in cols:
        if c is None:
            celulas.append(Celula("0.0", True) if num else Celula("'NULL'"))
        elif num:
            v = f"COALESCE({valor_sql(_ref(c), ponto_milhar=milhar[c])}, 0.0)"
            celulas.append(Celula(
                f"(0.0 - {v})" if negar else v, True,
                f"CASE WHEN {ilegivel_sql(_ref(c), ponto_milhar=milhar[c])} THEN {_ref(c)} END"
                if c in ilegiveis else None))
        else:
            celulas.append(Celula(_texto_sql(_ref(c))))
    rotulos = "".join(f"WHEN '{k}' THEN '{rotulo_chave(k)}' " for k in key_ids)
    celulas += [Celula(e) for e in (
        *(f"COALESCE(r.\"{k}\", 'NULL')" for k in key_ids),
        "COALESCE(r.status, 'NULL')",
        f"CASE r.key_id {rotulos}WHEN '{CHAVE_ESTORNO}' THEN '{CHAVE_ESTORNO}' ELSE 'NULL' END",
        "COALESCE(r.grupo, 'NULL')",
    )]
    return Bloco(table, celulas, cor, (
        f"LEFT JOIN \"{result_table}\" r ON r.origem = '{side}' AND r.row_id = b.rowid"))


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
