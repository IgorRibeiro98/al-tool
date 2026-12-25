import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { retry } from "@/hooks/useNotas";
import type { PedidoDeConciliacao } from "@/services/conciliacaoService";
import { confirmarNomes, conferirNomes, type ConferenciaDeNomes, type NomeConfirmado } from "@/services/nomesService";
import { oQueMudaOResultado } from "./pedido";
import { recarregarSeAtrasada } from "./useNova";

const CHAVE = "nomesDeColuna";

/** As colunas que mudaram de nome nas bases do pedido. `pedido`: nulo enquanto falta base ou regra. */
export function useNomes(pedido: PedidoDeConciliacao | null) {
    const cache = useQueryClient();
    // O nome da conciliação não muda a resposta, e o que a tela mostrou só é comparado ao gravar.
    const { nome: _nome, mostrado, ...corpo } = pedido ?? { etapas: [] };
    const texto = pedido && JSON.stringify([corpo, mostrado && oQueMudaOResultado(mostrado)]);
    const chave = [CHAVE, texto];
    const { data, isPlaceholderData } = useQuery({
        queryKey: chave,
        queryFn: async () => (await conferirNomes(corpo)).data,
        enabled: !!pedido,
        staleTime: 0,
        // O painel não some da tela enquanto se pergunta por mais uma base.
        placeholderData: keepPreviousData,
        retry,
    });

    const confirmar = async (confirmadas: NomeConfirmado[]) => {
        if (!pedido) return;
        try {
            const resposta = await confirmarNomes({ ...pedido, confirmadas });
            // Uma conferência pedida antes de gravar, também a de outras bases, não pode chegar por cima desta.
            await cache.cancelQueries({ queryKey: [CHAVE] });
            cache.setQueryData<ConferenciaDeNomes>(chave, resposta.data);
            // As de outras bases e regras podem ter as mesmas colunas.
            const outras = { queryKey: [CHAVE], predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[1] !== texto };
            cache.removeQueries({ ...outras, type: "inactive" });
            void cache.invalidateQueries(outras);
        } catch (erro) {
            await recarregarSeAtrasada(cache, erro);
            throw erro;
        }
    };

    return {
        nomes: pedido ? data : undefined,
        /** `nomes` ainda são os do pedido anterior. */
        deAntes: isPlaceholderData,
        confirmar,
    };
}
