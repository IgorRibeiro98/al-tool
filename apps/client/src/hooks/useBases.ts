import { useQueries, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { fetchBases, getBaseColumns } from '@/services/baseService';
import { columnsMapFromRows, type ColumnsMap } from '@/lib/columns';
import { retry } from './useNotas';

export const basesQueryKey = ['bases'] as const;
export const baseColumnsQueryKey = (baseId: number) => ['bases', baseId, 'columns'] as const;

type BasesQueryOptions = {
    // Aceita número fixo ou função (polling condicional ao estado dos dados).
    refetchInterval?: UseQueryOptions<Base[]>['refetchInterval'];
    enabled?: boolean;
    refetchOnMount?: 'always';
    // Mesmo que a lista tenha acabado de chegar.
    refetchOnWindowFocus?: 'always';
};

/** Lista de bases via react-query. `refetchInterval` opcional para telas com polling. */
export function useBasesQuery(options?: BasesQueryOptions) {
    return useQuery<Base[]>({
        queryKey: basesQueryKey,
        queryFn: async () => {
            const res = await fetchBases({ pageSize: 1000 });
            return res.data?.data ?? res.data ?? [];
        },
        refetchInterval: options?.refetchInterval ?? false,
        enabled: options?.enabled ?? true,
        refetchOnMount: options?.refetchOnMount,
        // Ao contrário do resto do app: é assim que uma janela descobre o que outra mudou nas bases.
        refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
        retry,
    });
}

/** Colunas de uma base (cacheadas por base). */
export function useBaseColumnsQuery(baseId?: number | null) {
    const id = Number(baseId);
    return useQuery<BaseColumn[]>({
        queryKey: baseColumnsQueryKey(id),
        queryFn: async () => {
            const res = await getBaseColumns(id);
            return res.data?.data ?? [];
        },
        enabled: Number.isFinite(id) && id > 0,
        staleTime: 60_000,
        retry,
    });
}

/**
 * Mapa baseId -> (sqlite_name -> excel_name) para um conjunto de bases,
 * usado nas listas de configuração para exibir nomes legíveis de coluna.
 */
export function useColumnsForBases(baseIds: number[]) {
    const ids = Array.from(new Set(baseIds.filter((id) => Number.isFinite(id) && id > 0))).sort((a, b) => a - b);
    return useQueries({
        queries: ids.map((id) => ({
            queryKey: baseColumnsQueryKey(id),
            queryFn: async () => {
                const res = await getBaseColumns(id);
                return (res.data?.data ?? []) as BaseColumn[];
            },
            staleTime: 60_000,
        })),
        combine: (results) => {
            const columnsByBase: Record<number, ColumnsMap> = {};
            results.forEach((r, i) => {
                columnsByBase[ids[i]] = columnsMapFromRows(r.data ?? []);
            });
            return { columnsByBase, isLoading: results.some((r) => r.isLoading) };
        },
    });
}
