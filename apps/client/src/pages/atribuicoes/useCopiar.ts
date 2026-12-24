import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha } from "@/hooks/useNotas";
import { createRun, startRun, type RecusaDaCopia } from "@/services/atribuicaoService";
import { jaComecou } from "./useIniciar";

type Pedido = Parameters<typeof createRun>[0];
type ErroDaCriacao = { response?: { status: number; data?: Partial<RecusaDaCopia> } } | null;
/** O que mudou desde que a tela carregou, se foi por isso que o app recusou. */
export const recusaDaCopia = (erro: unknown) => {
    const { status, data } = (erro as ErroDaCriacao)?.response ?? {};
    return status === 409 && data?.codigo ? (data as RecusaDaCopia) : null;
};
/** O app respondeu que não a criou. Um erro dele, ou nenhuma resposta, pode ter vindo depois de criar. */
export const naoCriou = (erro: unknown) => {
    const status = (erro as ErroDaCriacao)?.response?.status;
    return status != null && status < 500;
};

type Criada = { id: number; falhaAoIniciar?: string };

/**
 * Cria a atribuição e já a inicia. As duas coisas num pedido só: quem sai da tela no meio não deixa uma criada e parada.
 * Se ela foi criada e não começou, quem mostra isso é a tela dela, que deixa iniciar.
 */
export function useCopiar({ aoCriar, aoFalhar }: { aoCriar: (criada: Criada) => void; aoFalhar: (erro: unknown) => void }) {
    const cache = useQueryClient();
    const criar = async (pedido: Pedido) => {
        try {
            return await createRun(pedido);
        } catch (erro) {
            // Quando o motivo aparece, a tela já mostra as chaves e as bases como estão agora.
            if (recusaDaCopia(erro)) await Promise.all([["keysPairs"], basesQueryKey].map((queryKey) => cache.invalidateQueries({ queryKey })));
            throw erro;
        }
    };
    const envio = useMutation({
        mutationFn: async (pedido: Pedido): Promise<Criada> => {
            const { id } = (await criar(pedido)).data;
            try {
                await startRun(id);
            } catch (erro) {
                if (!jaComecou(erro)) return { id, falhaAoIniciar: explicarFalha("A cópia não começou", erro) };
            }
            return { id };
        },
        onSuccess: () => {
            // As bases também: ela escreve na de destino, e é a lista delas que diz que há uma em curso.
            for (const queryKey of [["atribuicoes"], basesQueryKey]) void cache.invalidateQueries({ queryKey });
        },
    });
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const enviando = useRef(false);
    return {
        enviando: envio.isPending || envio.isSuccess,
        copiar: (pedido: Pedido) => {
            if (enviando.current) return;
            enviando.current = true;
            envio.mutate(pedido, {
                onSuccess: aoCriar,
                onError: (erro) => {
                    enviando.current = false;
                    aoFalhar(erro);
                },
            });
        },
    };
}
