import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useAnuncioDoFim } from "@/hooks/useAnuncioDoFim";
import { basesQueryKey } from "@/hooks/useBases";
import { podeExistir, retry } from "@/hooks/useNotas";
import { isExportStatusActive } from "@/lib/conciliacaoStatus";
import { getResults, getRun, isRunActive } from "@/services/atribuicaoService";
import { fimDaAtribuicao } from "./textos";

const INTERVALO_MS = 2000;
const POR_PAGINA = 50;

const chaveDa = (id: number) => ["atribuicoes", id];

/** Uma atribuição, consultada de novo enquanto ela roda ou o XLSX dela é gerado. */
export function useAtribuicao(id: number) {
    const cache = useQueryClient();
    const { data: run, error, refetch } = useQuery({
        queryKey: chaveDa(id),
        queryFn: async () => (await getRun(id)).data,
        enabled: podeExistir(id),
        // A base que recebeu a cópia pode ter sido lida de novo, e a cópia não estar mais nela.
        staleTime: 0,
        refetchInterval: ({ state }) => (isRunActive(state.data?.status) || isExportStatusActive(state.data?.export_status) ? INTERVALO_MS : false),
        retry,
    });
    const vista = useMemo(() => (run ? [run] : []), [run]);
    const anuncio = useAnuncioDoFim(vista, fimDaAtribuicao, () => void cache.invalidateQueries({ queryKey: basesQueryKey }));
    return {
        run,
        erro: error,
        anuncio,
        tentarDeNovo: () => void refetch(),
        // As listas também mudam, e perguntam quando forem abertas.
        atualizar: useCallback(() => cache.invalidateQueries({ queryKey: chaveDa(id), exact: true }), [cache, id]),
    };
}

/** Uma página do resultado. Enquanto a pedida não chega, a anterior continua, e `antiga` diz isso. */
export function useResultado(id: number, ativo: boolean, pagina: number, busca: string) {
    const pedir = async (page: number) => (await getResults(id, page, POR_PAGINA, busca || undefined)).data;
    const { data, error, isPlaceholderData, refetch } = useQuery({
        queryKey: [...chaveDa(id), "resultado", busca, pagina],
        queryFn: async () => {
            const veio = await pedir(pagina);
            // Além do fim (endereço antigo): vale a última.
            const dados = veio.totalPages > 0 && pagina > veio.totalPages ? await pedir(veio.totalPages) : veio;
            return { busca, dados };
        },
        enabled: ativo,
        placeholderData: keepPreviousData,
        retry,
    });
    return { resultado: data?.dados, buscaDele: data?.busca, erro: error, antiga: isPlaceholderData, tentarDeNovo: () => void refetch() };
}
