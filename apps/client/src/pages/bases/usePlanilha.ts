import { replaceEqualDeep, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { basesQueryKey } from "@/hooks/useBases";
import { retry } from "@/hooks/useNotas";
import { fetchBasePreview } from "@/services/baseService";

const chaveDaPlanilha = (baseId: number) => ["planilha", baseId];

/**
 * As colunas, as linhas e a coluna de valor da base, que vêm juntas, na mesma versão. Quando a base muda, a versão nova é
 * buscada, e até ela chegar vale a anterior, inteira.
 */
export function usePlanilha(base: Base | undefined, ativa: boolean) {
    const cache = useQueryClient();
    const id = base?.id ?? 0;
    const { data, dataUpdatedAt, error, refetch } = useQuery<BasePreview>({
        // Outra leitura do arquivo é outra planilha, e a de antes não aparece no lugar dela.
        queryKey: [...chaveDaPlanilha(id), base?.ingest_job?.id],
        queryFn: async () => (await fetchBasePreview(id)).data,
        enabled: !!base && ativa,
        // Quem volta para a tela não vê a de quando saiu.
        gcTime: 0,
        // Uma resposta atrasada não desfaz o que já está na tela.
        structuralSharing: (antes, agora) =>
            antes && (agora as BasePreview).versao < (antes as BasePreview).versao ? antes : replaceEqualDeep(antes, agora),
        retry,
    });

    const versao = base?.versao ?? 0;
    const velha = !!data && data.versao < versao;
    useEffect(() => {
        // A que já estava a caminho pode ter saído antes da mudança: se chegar velha, `dataUpdatedAt` pede outra.
        if (velha) void refetch({ cancelRefetch: false });
    }, [velha, versao, dataUpdatedAt, refetch]);

    // Escolher a coluna de valor também muda os avisos.
    const colunaDeValor = data?.coluna_valor;
    const vista = useRef(colunaDeValor);
    useEffect(() => {
        if (vista.current !== undefined && vista.current !== colunaDeValor) {
            void cache.invalidateQueries({ queryKey: ["avisos", "base", id] });
        }
        vista.current = colunaDeValor;
    }, [colunaDeValor, id, cache]);

    return { planilha: data, erro: error, tentarDeNovo: () => void refetch() };
}

/** A base mudou por algo pedido nesta tela: só termina com a planilha nova à vista. */
export const atualizarBase = (cache: QueryClient, baseId: number) =>
    Promise.all([
        ...[chaveDaPlanilha(baseId), [...basesQueryKey, baseId]].map((queryKey) => cache.invalidateQueries({ queryKey })),
        cache.invalidateQueries({ queryKey: basesQueryKey, exact: true }),
    ]);

export const colunasDaPlanilha = (cache: QueryClient, baseId: number) =>
    cache.getQueriesData<BasePreview>({ queryKey: chaveDaPlanilha(baseId) }).flatMap(([, planilha]) => planilha?.colunas ?? []);

/** A marca de dinheiro não mexe nas linhas. Se nada mais mudou na base, basta anotá-la na planilha que já está aqui. */
export async function anotarMarca(cache: QueryClient, baseId: number, marcada: BaseColumn & { versao: number }) {
    const daBase = { queryKey: chaveDaPlanilha(baseId) };
    const { versao, is_monetary } = marcada;
    cache.setQueriesData<BasePreview>(daBase, (planilha) =>
        planilha?.versao === versao - 1
            ? { ...planilha, versao, colunas: planilha.colunas.map((c) => (c.id === marcada.id ? { ...c, is_monetary } : c)) }
            : planilha,
    );
    const mudouMais = cache.getQueriesData<BasePreview>(daBase).some(([, planilha]) => planilha && planilha.versao < versao);
    if (mudouMais) await atualizarBase(cache, baseId);
}
