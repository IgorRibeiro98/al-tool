import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { basesQueryKey } from "@/hooks/useBases";

/** Algo a dizer sobre uma coluna, na própria coluna. */
export type Recado = {
    chave: string;
    /** O nome dela no banco. */
    coluna: string;
    tipo: "andamento" | "falha" | "aviso";
    texto: string;
    aoDispensar?: () => void;
};

type Pedir<V, R> = {
    fazer: (pedido: V) => Promise<R>;
    /** O que muda junto, além da própria base. O pedido só termina com a tela atualizada. */
    muda?: ReadonlyArray<readonly unknown[]>;
    /** Um de cada vez, na ordem em que foram feitos. */
    emOrdem?: boolean;
};

/**
 * Os pedidos de um tipo feitos às colunas de uma base. Eles moram no cache, e não na tela: quem sai e volta encontra
 * o que está em curso e o que falhou.
 */
export function usePedidos<V, R>(baseId: number, tipo: string, { fazer, muda = [], emOrdem }: Pedir<V, R>) {
    const cache = useQueryClient();
    const mutationKey = [...basesQueryKey, baseId, tipo];

    const { mutate } = useMutation({
        mutationKey,
        mutationFn: fazer,
        networkMode: "always", // o servidor é este computador: sem internet, ele responde igual
        scope: emOrdem ? { id: mutationKey.join(" ") } : undefined,
        // Também quando falha: a base pode ter sido excluída em outra janela, e é assim que a tela descobre.
        onSettled: () => Promise.all([[...basesQueryKey, baseId], ...muda].map((queryKey) => cache.invalidateQueries({ queryKey }))),
    });

    /** Do mais velho ao mais novo. */
    const pedidos = useMutationState({
        filters: { mutationKey },
        select: ({ mutationId, state }) => ({
            id: mutationId,
            estado: state.status,
            pedido: state.variables as V,
            resposta: state.data as R | undefined,
            erro: state.error as unknown,
        }),
    });

    return {
        pedidos,
        pedir: (pedido: V) => mutate(pedido),
        /** Na hora: o segundo clique de um clique duplo vem antes de a tela saber do primeiro. */
        emCurso: (igual: (pedido: V) => boolean = () => true) =>
            cache.getMutationCache().findAll({ mutationKey, status: "pending" }).some((m) => igual(m.state.variables as V)),
        esquecer: (id: number) => {
            const feito = cache.getMutationCache().getAll().find((m) => m.mutationId === id);
            if (feito) cache.getMutationCache().remove(feito);
        },
    };
}
