import { useQuery, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { basesQueryKey, useBasesQuery } from "@/hooks/useBases";
import { mensagemDoErro, naoExiste, podeExistir, retry, useRodada } from "@/hooks/useNotas";
import { fetchConciliacoes } from "@/services/conciliacaoService";
import { fetchConfigsCancelamento, fetchConfigsConciliacao, fetchConfigsEstorno, fetchConfigsMapeamento } from "@/services/configsService";

// As telas de regras usam as mesmas chaves e invalidam ao criar uma. `staleTime`: quem volta de lá tem de achá-la.
const useRegras = <T>(chave: string, buscar: () => Promise<{ data: T[] }>) =>
    useQuery<T[]>({ queryKey: [chave], queryFn: async () => (await buscar()).data ?? [], staleTime: 0, retry });

const CHAVES_DAS_REGRAS = ["configsConciliacao", "configsEstorno", "configsCancelamento", "configsMapeamento"];

/** Uma regra ou uma base não é mais a que a tela mostrou, e por isso o app recusou. */
export const telaAtrasada = (erro: unknown) => (erro as { response?: { data?: { codigo?: string } } }).response?.data?.codigo === "TELA_ATRASADA";

/**
 * Se o app recusou por isso, busca tudo de novo: quando o motivo aparece, a tela já mostra
 * todas como estão agora.
 */
export async function recarregarSeAtrasada(cache: QueryClient, erro: unknown) {
    if (!telaAtrasada(erro)) return;
    await Promise.all([basesQueryKey, ...CHAVES_DAS_REGRAS.map((c) => [c])].map((queryKey) => cache.invalidateQueries({ queryKey })));
}

/** Veio nesta visita à tela, e não de uma anterior. */
const chegou = (q: Pick<UseQueryResult, "isFetchedAfterMount" | "isFetching" | "isSuccess">) =>
    q.isFetchedAfterMount || (q.isSuccess && !q.isFetching);

/** Tudo de que a tela precisa para abrir já com as escolhas feitas. `idDe`: a conciliação a repetir. */
export function useNova(idDe: string | null) {
    // Enquanto uma base é lida, quem pergunta de novo é o LeitorAutomatico, no mesmo cache.
    const bases = useBasesQuery({ refetchOnMount: "always" });
    const conciliacao = useRegras<ConfigConciliacao>("configsConciliacao", fetchConfigsConciliacao);
    const estorno = useRegras<ConfigEstorno>("configsEstorno", fetchConfigsEstorno);
    const cancelamento = useRegras<ConfigCancelamento>("configsCancelamento", fetchConfigsCancelamento);
    const mapeamento = useRegras<ConfigMapeamento>("configsMapeamento", fetchConfigsMapeamento);
    const ultima = useQuery({
        queryKey: ["conciliacoes", "ultima"],
        queryFn: async () => (await fetchConciliacoes({ page: 1, pageSize: 1, status: "DONE" })).data.data[0] ?? null,
        staleTime: 0,
        retry,
    });
    const id = Number(idDe);
    const repete = !!idDe && podeExistir(id);
    const de = useRodada(id, repete);

    const semDe = !!idDe && (!repete || naoExiste(de.error));
    const precisa = [bases, conciliacao, estorno, cancelamento, mapeamento, ultima, ...(repete && !semDe ? [de] : [])];
    const pronto = precisa.every((q) => q.data !== undefined && chegou(q));
    // Depois de abrir, uma consulta que falha ou recomeça não pode tirar da tela o que já foi preenchido.
    const [abriu, setAbriu] = useState(false);
    if (pronto && !abriu) setAbriu(true);
    const falhas = precisa.filter((q) => q.data === undefined && q.isError && !q.isFetching);

    return {
        estado: abriu ? ("aberta" as const) : falhas.length > 0 ? ("falha" as const) : ("carregando" as const),
        bases: bases.data ?? [],
        regras: {
            conciliacao: conciliacao.data ?? [],
            estorno: estorno.data ?? [],
            cancelamento: cancelamento.data ?? [],
            mapeamento: mapeamento.data ?? [],
        },
        ultima: ultima.data ?? undefined,
        de: semDe ? undefined : de.data?.job,
        /** A que o endereço manda repetir não existe mais. */
        semDe,
        mensagemDaFalha: mensagemDoErro(falhas[0]?.error),
        tentarDeNovo: () => falhas.forEach((q) => void q.refetch()),
    };
}
