import { useQueries, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { fetchBases, getBaseColumns } from '@/services/baseService';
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

const consultaDeColunas = (id: number) => ({
    queryKey: baseColumnsQueryKey(id),
    queryFn: async (): Promise<BaseColumn[]> => {
        const res = await getBaseColumns(id);
        return res.data?.data ?? [];
    },
    enabled: Number.isFinite(id) && id > 0,
    staleTime: 60_000,
    retry,
});

/** Colunas de uma base (cacheadas por base). */
export const useBaseColumnsQuery = (baseId?: number | null) => useQuery<BaseColumn[]>(consultaDeColunas(Number(baseId)));

/** As de várias bases, na ordem dada. */
export const useColunasDasBases = (ids: number[]) => useQueries({ queries: ids.map(consultaDeColunas) });
