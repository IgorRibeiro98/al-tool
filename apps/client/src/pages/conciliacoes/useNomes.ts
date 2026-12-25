import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { naoCriou } from "@/lib/envio";
import { retry } from "@/hooks/useNotas";
import type { PedidoDeConciliacao } from "@/services/conciliacaoService";
import { confirmarNomes, conferirNomes, type ConferenciaDeNomes, type NomeConfirmado } from "@/services/nomesService";
import { oQueMudaOResultado } from "./pedido";
import { recarregarSeAtrasada } from "./useNova";

const CHAVE = "nomesDeColuna";

/** Para quem muda os nomes guardados em outra tela: na volta, Nova conciliação pergunta de novo, sem mostrar a resposta de antes. */
export const esquecerConferencias = (cache: QueryClient) => cache.removeQueries({ queryKey: [CHAVE], type: "inactive" });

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

    /** O pedido que se gravou sem saber no que deu: a resposta dele na tela só vale quando outra chegar. */
    const [revendo, setRevendo] = useState<string | null>(null);

    /** Enquanto roda, o pedido não pode mudar: quem chama segura as bases e as regras. */
    const confirmar = async (confirmadas: NomeConfirmado[]) => {
        if (!pedido) return;
        try {
            const resposta = await confirmarNomes({ ...pedido, confirmadas });
            // Uma conferência pedida antes de gravar não pode chegar por cima desta.
            await cache.cancelQueries({ queryKey: [CHAVE] });
            cache.setQueryData<ConferenciaDeNomes>(chave, resposta.data);
            // As de outras bases e regras podem ter as mesmas colunas.
            esquecerConferencias(cache);
            // Quem saiu e voltou enquanto se gravava já pode estar perguntando por outra.
            void cache.invalidateQueries({ queryKey: [CHAVE], predicate: (q) => q.queryKey[1] !== texto });
        } catch (erro) {
            await recarregarSeAtrasada(cache, erro);
            if (!naoCriou(erro)) {
                setRevendo(texto);
                void cache.invalidateQueries({ queryKey: [CHAVE] }).finally(() => setRevendo((atual) => (atual === texto ? null : atual)));
            }
            throw erro;
        }
    };

    return {
        nomes: pedido ? data : undefined,
        /** `nomes` são os do pedido anterior, ou os de antes de uma gravação que não se sabe se valeu. */
        deAntes: isPlaceholderData || (!!pedido && revendo === texto),
        confirmar,
    };
}
