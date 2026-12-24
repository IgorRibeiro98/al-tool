import { type InfiniteData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { basesQueryKey } from "@/hooks/useBases";
import { mensagemDoErro, retry } from "@/hooks/useNotas";
import { shouldPollJob } from "@/lib/conciliacaoStatus";
import { fetchBases } from "@/services/baseService";
import { fetchConciliacoes, fetchPendencias } from "@/services/conciliacaoService";
import { fimDaRodada } from "./textos";

const POR_PAGINA = 20;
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

const rodadas = (paginas: Array<PaginatedResult<JobConciliacao>> = []) => {
    // Uma rodada nova empurra as outras, e a mesma vem no fim de uma página e no começo da outra.
    const porId = new Map(paginas.flatMap((p) => p.data).map((job) => [job.id, job]));
    return [...porId.values()];
};

/** O que a tela inicial mostra, e quando perguntar de novo. */
export function useConciliacoes() {
    const cache = useQueryClient();
    const lista = useInfiniteQuery({
        queryKey: LISTA,
        queryFn: async ({ pageParam }) => (await fetchConciliacoes({ page: pageParam, pageSize: POR_PAGINA })).data,
        initialPageParam: 1,
        getNextPageParam: (ultima) => (ultima.page < ultima.totalPages ? ultima.page + 1 : undefined),
        staleTime: 0,
        refetchInterval: ({ state }) => {
            const jobs = rodadas(state.data?.pages);
            if (jobs.some(shouldPollJob)) return INTERVALO_MS;
            return jobs.some((job) => job.status === "DONE" && !job.resumo) && SEM_CONTAGEM_MS;
        },
        retry,
    });
    const pendencias = useQuery({
        queryKey: PENDENCIAS,
        queryFn: async () => (await fetchPendencias()).data.data,
        staleTime: 0,
        retry,
    });
    const paginas = lista.data?.pages;
    const jobs = useMemo(() => rodadas(paginas), [paginas]);

    // Só interessa sem conciliação nenhuma: diz se é o primeiro uso.
    const temBase = useQuery<boolean>({ ...EXISTE_BASE, enabled: !!lista.data && jobs.length === 0 });

    // Totais diferentes: algo entrou ou saiu entre uma página e outra, e uma linha pode ter sido pulada.
    const mudou = new Set(paginas?.map((p) => p.total)).size > 1;
    const { refetch } = lista;
    useEffect(() => {
        if (mudou) void refetch();
    }, [mudou, paginas, refetch]);

    // O que está guardado também conta: quem volta de outra tela ouve, uma vez, o que terminou enquanto estava fora.
    const estavam = useRef(new Map<number, JobStatus>());
    const [anuncio, setAnuncio] = useState({ vez: 0, texto: "" });
    useEffect(() => {
        const antes = new Map(estavam.current);
        jobs.forEach((job) => estavam.current.set(job.id, job.status));
        const terminaram = jobs.filter((job) => !shouldPollJob(job) && ["PENDING", "RUNNING"].includes(antes.get(job.id) ?? ""));
        if (terminaram.length === 0) return;
        // A fila anda da mais antiga para a mais nova.
        const texto = terminaram.reverse().map(fimDaRodada).join(". ");
        setAnuncio(({ vez }) => ({ vez: vez + 1, texto }));
        void cache.invalidateQueries({ queryKey: PENDENCIAS });
    }, [jobs, cache]);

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
        /** "Fornecedores 12/2025 terminou, 215 pendentes de 1.116 notas". `vez` muda mesmo quando o texto se repete. */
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
        haMais: lista.hasNextPage,
        buscandoMais: lista.isFetchingNextPage,
        maisFalhou: lista.isFetchNextPageError,
        /** Verdadeiro se elas chegaram. */
        mostrarMais: async () => !(await lista.fetchNextPage()).isFetchNextPageError,
    };
}
