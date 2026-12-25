import { keepPreviousData, useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { retry } from "./useNotas";

const POR_PAGINA = 20;

const semRepetir = <T extends { id: number }>(paginas: Array<PaginatedResult<T>> = []) => {
    // Um item novo empurra os outros, e o mesmo vem no fim de uma página e no começo da outra.
    const porId = new Map(paginas.flatMap((p) => p.data).map((item) => [item.id, item]));
    return [...porId.values()];
};

type Lista<T, P> = {
    queryKey: readonly unknown[];
    buscar: (pedido: { page: number; pageSize: number }) => Promise<{ data: P }>;
    /** De quanto em quanto tempo perguntar de novo, pelo que chegou por último. */
    intervalo: (itens: T[], ultima: P | undefined) => number | false;
    /** Voltar para a janela também pergunta. */
    aoVoltar?: boolean;
    /** Ao trocar a `queryKey`, o que estava na tela fica até o outro chegar. */
    manterAnterior?: boolean;
};

/** Uma lista que cresce de 20 em 20, da mais nova para a mais antiga, e se atualiza sozinha. */
export function useListaEmPaginas<T extends { id: number }, P extends PaginatedResult<T> = PaginatedResult<T>>({
    queryKey,
    buscar,
    intervalo,
    aoVoltar = false,
    manterAnterior = false,
}: Lista<T, P>) {
    const lista = useInfiniteQuery({
        queryKey,
        queryFn: async ({ pageParam }) => (await buscar({ page: pageParam, pageSize: POR_PAGINA })).data,
        initialPageParam: 1,
        getNextPageParam: (ultima: P) => (ultima.page < ultima.totalPages ? ultima.page + 1 : undefined),
        staleTime: 0,
        refetchOnWindowFocus: aoVoltar,
        placeholderData: manterAnterior ? keepPreviousData<InfiniteData<P, number>> : undefined,
        refetchInterval: ({ state }) => intervalo(semRepetir<T>(state.data?.pages), state.data?.pages[0]),
        retry,
    });
    const paginas = lista.data?.pages;
    const itens = useMemo(() => semRepetir<T>(paginas), [paginas]);

    // Totais diferentes: algo entrou ou saiu entre uma página e outra, e uma linha pode ter sido pulada.
    const mudou = new Set(paginas?.map((p) => p.total)).size > 1;
    const { refetch } = lista;
    useEffect(() => {
        if (mudou) void refetch();
    }, [mudou, paginas, refetch]);

    return {
        lista,
        itens,
        haMais: lista.hasNextPage,
        buscandoMais: lista.isFetchingNextPage,
        maisFalhou: lista.isFetchNextPageError,
        /** Verdadeiro se elas chegaram. */
        mostrarMais: async () => !(await lista.fetchNextPage()).isFetchNextPageError,
    };
}
