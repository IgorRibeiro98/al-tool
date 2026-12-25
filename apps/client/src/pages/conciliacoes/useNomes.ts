import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { naoCriou } from "@/lib/envio";
import { retry } from "@/hooks/useNotas";
import { LADOS, lendo, type Lado } from "@/lib/bases";
import { ETAPAS } from "@/lib/etapas";
import type { PedidoDeConciliacao } from "@/services/conciliacaoService";
import { confirmarNomes, conferirNomes, fetchRegrasQueServem, type ConferenciaDeNomes, type NomeConfirmado, type QueServem } from "@/services/nomesService";
import { ativas, type Regras } from "./escolhaInicial";
import { conteudoDaRegra, oQueMudaOResultado } from "./pedido";
import { recarregarSeAtrasada } from "./useNova";

const CHAVE = "nomesDeColuna";
const QUE_SERVEM = "regrasQueServem";

/** A que está a caminho foi pedida antes da mudança, e `invalidateQueries` esperaria por ela se fosse a primeira. */
const perguntarQueServem = (cache: QueryClient) =>
    cache.cancelQueries({ queryKey: [QUE_SERVEM] }).then(() => cache.invalidateQueries({ queryKey: [QUE_SERVEM] }));

/** Os nomes guardados mudaram: pergunta de novo que regras servem, a conferência que está na tela é refeita, e as outras não reaparecem com a resposta de antes. `menos`: a que já tem a nova. */
export function esquecerConferencias(cache: QueryClient, menos?: string) {
    cache.removeQueries({ queryKey: [CHAVE], type: "inactive" });
    void cache.invalidateQueries({ queryKey: [CHAVE], predicate: (q) => q.queryKey[1] !== menos });
    void perguntarQueServem(cache);
}

const NENHUMA: QueServem = { conciliacao: [], estorno: [], cancelamento: [] };

type ParaSaberQueServem = {
    marcadas: Record<Lado, Base[]>;
    regras: Regras;
    /** Há etapa cuja regra ninguém escolheu. */
    ativa: boolean;
    /** Alguma delas já tem as bases de que precisa. */
    temBases: boolean;
};

/** As regras que servem para as bases marcadas. */
export function useQueServem({ marcadas, regras, ativa, temBases }: ParaSaberQueServem) {
    const emOrdem = (lado: Lado) => [...marcadas[lado]].sort((x, y) => x.id - y.id);
    const ids = (lado: Lado) => emOrdem(lado).map((b) => b.id);
    // Uma base lida de novo, ou uma regra editada em outra janela, pode mudar a resposta.
    const assunto = [
        LADOS.map((lado) => emOrdem(lado).map((b) => [b.id, lendo(b) ? null : b.leituras])),
        ETAPAS.map(({ id }) => ativas(regras, id).map((r) => [r.id, conteudoDaRegra(r)])),
    ];
    const cache = useQueryClient();
    const chave = [QUE_SERVEM, temBases && JSON.stringify(assunto)];
    const { data, isPending, isPlaceholderData } = useQuery<QueServem | null>({
        queryKey: chave,
        queryFn: async () => {
            if (!temBases) return NENHUMA;
            try {
                return (await fetchRegrasQueServem(ids("a"), ids("b"))).data;
            } catch (erro) {
                // Já havia uma resposta para estas bases: fica ela.
                if (cache.getQueryData(chave)) throw erro;
                // Como erro, a espera pelas próximas bases mostraria a resposta de outras, mais antiga que a falha.
                return null;
            }
        },
        enabled: ativa,
        // A cada visita à tela pergunta de novo: na volta de Regras, a de antes traria a regra errada por um instante.
        gcTime: 0,
        // A regra na tela não vai e volta a cada base marcada.
        placeholderData: keepPreviousData,
        // Sem resposta, a tela segue sem ela: insistir só faria esperar mais.
        retry: false,
    });
    return {
        servem: (ativa && data) || undefined,
        /** `servem` é destas bases, e não das de antes. Continua sendo se perguntar de novo falha. */
        destas: ativa && !!data && !isPlaceholderData,
        esperando: ativa && temBases && (isPending || isPlaceholderData),
    };
}

/**
 * As colunas que mudaram de nome nas bases do pedido. `pedido`: nulo enquanto falta base ou regra. `aguardar`: a regra
 * dele pode estar para ser trocada, e por enquanto não se pergunta nada sobre ela.
 */
export function useNomes(pedido: PedidoDeConciliacao | null, aguardar: boolean) {
    const cache = useQueryClient();
    // O nome da conciliação não muda a resposta, e o que a tela mostrou só é comparado ao gravar.
    const { nome: _nome, mostrado, ...corpo } = pedido ?? { etapas: [] };
    const texto = pedido && !aguardar && JSON.stringify([corpo, mostrado && oQueMudaOResultado(mostrado)]);
    const chave = [CHAVE, texto];
    const { data, isPlaceholderData } = useQuery({
        queryKey: chave,
        queryFn: async () => (await conferirNomes(corpo)).data,
        enabled: !!texto,
        staleTime: 0,
        // O painel não some da tela enquanto se pergunta por mais uma base.
        placeholderData: keepPreviousData,
        retry,
    });

    /** O pedido que se gravou sem saber no que deu: a resposta dele na tela só vale quando outra chegar. */
    const [revendo, setRevendo] = useState<string | null>(null);

    /** Enquanto roda, o pedido não pode mudar: quem chama segura as bases e as regras. */
    const confirmar = async (confirmadas: NomeConfirmado[]) => {
        if (!pedido || !texto) return;
        try {
            const resposta = await confirmarNomes({ ...pedido, confirmadas });
            // Uma conferência pedida antes de gravar não pode chegar por cima desta.
            await cache.cancelQueries({ queryKey: [CHAVE] });
            cache.setQueryData<ConferenciaDeNomes>(chave, resposta.data);
            // As de outras bases e regras podem ter as mesmas colunas, e quem saiu e voltou enquanto se gravava já pode
            // estar perguntando por uma delas.
            esquecerConferencias(cache, texto);
        } catch (erro) {
            await recarregarSeAtrasada(cache, erro);
            if (!naoCriou(erro)) {
                setRevendo(texto);
                void perguntarQueServem(cache);
                void cache.invalidateQueries({ queryKey: [CHAVE] }).finally(() => setRevendo((atual) => (atual === texto ? null : atual)));
            }
            throw erro;
        }
    };

    return {
        nomes: pedido ? data : undefined,
        /** `nomes` são os do pedido anterior, ou os de antes de uma gravação que não se sabe se valeu. */
        deAntes: aguardar || isPlaceholderData || (!!pedido && revendo === texto),
        confirmar,
    };
}
