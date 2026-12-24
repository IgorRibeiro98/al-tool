import { type InfiniteData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useAnuncioDoFim } from "@/hooks/useAnuncioDoFim";
import { basesQueryKey } from "@/hooks/useBases";
import { useListaEmPaginas } from "@/hooks/useListaEmPaginas";
import { mensagemDoErro, retry } from "@/hooks/useNotas";
import { shouldPollJob } from "@/lib/conciliacaoStatus";
import { fetchBases } from "@/services/baseService";
import { fetchConciliacoes, fetchPendencias } from "@/services/conciliacaoService";
import { fimDaRodada } from "./textos";

const INTERVALO_MS = 2000;
/** O app conta em segundo plano, ao abrir, o que é de versão anterior: o número chega sem nada estar rodando. */
const SEM_CONTAGEM_MS = 5000;

const LISTA = ["conciliacoes", "lista"];
const PENDENCIAS = ["conciliacoes", "pendencias"];

const EXISTE_BASE = {
    queryKey: [...basesQueryKey, "existe"],
    queryFn: async () => (await fetchBases({ pageSize: 1 })).data.total > 0,
    staleTime: 0,
    retry,
};

/** O que a tela inicial mostra, e quando perguntar de novo. */
export function useConciliacoes() {
    const cache = useQueryClient();
    const { lista, itens: jobs, ...mais } = useListaEmPaginas<JobConciliacao>({
        queryKey: LISTA,
        buscar: fetchConciliacoes,
        intervalo: (jobs) => {
            if (jobs.some(shouldPollJob)) return INTERVALO_MS;
            return jobs.some((job) => job.status === "DONE" && !job.resumo) && SEM_CONTAGEM_MS;
        },
    });
    const pendencias = useQuery({
        queryKey: PENDENCIAS,
        queryFn: async () => (await fetchPendencias()).data.data,
        staleTime: 0,
        retry,
    });

    // Só interessa sem conciliação nenhuma: diz se é o primeiro uso.
    const temBase = useQuery<boolean>({ ...EXISTE_BASE, enabled: !!lista.data && jobs.length === 0 });

    const anuncio = useAnuncioDoFim(jobs, fimDaRodada, () => void cache.invalidateQueries({ queryKey: PENDENCIAS }));

    const estado = (): "carregando" | "falha" | "lista" | "primeiro uso" => {
        if (!lista.data) return lista.isError ? "falha" : "carregando";
        // Só na primeira vez: se elas falharam, a nova tentativa não pode esconder a lista.
        if (pendencias.isPending && !pendencias.isFetchedAfterMount) return "carregando";
        if (jobs.length > 0 || pendencias.data?.length) return "lista";
        if (temBase.data === undefined) return temBase.isError ? "falha" : "carregando";
        // Ao voltar de Importar, o que está guardado ainda é o vazio de antes.
        const chegou = [lista, pendencias, temBase].every((q) => q.isFetchedAfterMount);
        if (!chegou) return "carregando";
        return temBase.data ? "lista" : "primeiro uso";
    };

    return {
        estado: estado(),
        jobs,
        pendencias: pendencias.data ?? [],
        /** "Fornecedores 12/2025 terminou, 215 pendentes de 1.116 notas". */
        anuncio,
        mensagemDaFalha: mensagemDoErro(lista.error ?? temBase.error),
        /** A lista está na tela, mas a última consulta não deu certo. */
        desatualizada: lista.isRefetchError,
        tentarDeNovo: () => {
            void (lista.isError ? lista : temBase).refetch();
            if (pendencias.isError) void pendencias.refetch();
        },
        atualizar: useCallback(async () => {
            await Promise.all([LISTA, PENDENCIAS].map((queryKey) => cache.invalidateQueries({ queryKey })));
            // Sem nenhuma, a tela pode virar a de primeiro uso: que seja antes de o diálogo devolver o foco.
            const guardada = cache.getQueryData<InfiniteData<PaginatedResult<JobConciliacao>>>(LISTA);
            if (!guardada?.pages.some((p) => p.data.length > 0)) await cache.prefetchQuery(EXISTE_BASE);
        }, [cache]),
        mais,
    };
}
