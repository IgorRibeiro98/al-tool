// Helpers de colunas/bases compartilhados entre as páginas de configuração.

export type ColumnsMap = Record<string, string>;

/** Converte as linhas da API de colunas para o shape usado nos selects dos formulários. */
export function mapColumns(rows: BaseColumn[]): Column[] {
    return (rows || []).map((r) => ({
        excel: r.excel_name ?? null,
        sqlite: r.sqlite_name ?? null,
        index: r.col_index != null ? String(r.col_index) : null,
    }));
}

/** Mapa sqlite_name -> excel_name (fallback: o próprio sqlite_name). */
export function columnsMapFromRows(rows: BaseColumn[]): ColumnsMap {
    return (rows || []).reduce<ColumnsMap>((acc, r) => {
        if (r?.sqlite_name) acc[r.sqlite_name] = r.excel_name ?? r.sqlite_name;
        return acc;
    }, {});
}

/** Mapa id -> nome legível da base. */
export function buildBasesMap(bases: Array<Pick<Base, 'id' | 'nome'>>): Record<number, string> {
    return (bases || []).reduce<Record<number, string>>((acc, b) => {
        if (b?.id != null) acc[b.id] = b.nome ?? String(b.id);
        return acc;
    }, {});
}

/** Nome de exibição (excel) de uma coluna sqlite de uma base; fallback: o nome sqlite. */
export function formatColumnDisplay(
    columnsByBase: Record<number, ColumnsMap>,
    baseId?: number | null,
    sqliteName?: string | null,
): string {
    if (!sqliteName) return '-';
    const map = columnsByBase[Number(baseId)] || {};
    return map[sqliteName] ?? sqliteName;
}
