import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { shouldPollJob } from "@/lib/conciliacaoStatus";
import type { Situacao } from "@/lib/situacao";
import { getConciliacao } from "@/services/conciliacaoService";
import { fetchNota, fetchNotas, type FiltroNotas, type PaginaDeNotas } from "@/services/notasService";

const INTERVALO_MS = 5000;

type ErroDaApi = { response?: { status?: number; data?: { error?: string } } } | null;

export const naoExiste = (erro: unknown) => (erro as ErroDaApi)?.response?.status === 404;
export const mensagemDoErro = (erro: unknown) => (erro as ErroDaApi)?.response?.data?.error;

/** "A leitura não começou: banco ocupado", ou o que fazer se o app não disse por quê, ou nem respondeu. */
export function explicarFalha(oQue: string, erro: unknown) {
    const motivo = mensagemDoErro(erro);
    if (motivo) return `${oQue}: ${motivo}`;
    if ((erro as ErroDaApi)?.response) return `${oQue}. O app encontrou um erro que não soube explicar. Tente de novo.`;
    return `${oQue}. O app não respondeu. Veja se ele ainda está aberto e tente de novo.`;
}

/** O backend é local: se ele respondeu, perguntar de novo dá a mesma resposta. */
export const retry = (falhas: number, erro: unknown) => !(erro as ErroDaApi)?.response && falhas < 1;

export const podeExistir = (id: number) => Number.isSafeInteger(id) && id > 0;

/** `grupos`: as notas de cada grupo do motor, em qualquer rodada. `linhas`: quantas cada base tem no resultado. */
export type NotasContadas = PaginaDeNotas["resumo"] & {
    grupos: Array<{ situacao: Situacao | null; grupo: string; notas: number }>;
    linhas: { a: number; b: number };
};

/** O job da conciliação, consultado de novo enquanto ele está na fila ou rodando. */
export function useRodada(id: number, ativa = true) {
    return useQuery<{ job: JobConciliacao; metrics: { notas: NotasContadas | null } | null }>({
        queryKey: ["conciliacoes", id],
        queryFn: async () => {
            const { data } = await getConciliacao(id);
            return { job: data.job, metrics: data.metrics };
        },
        enabled: ativa && podeExistir(id),
        refetchInterval: ({ state }) => (shouldPollJob(state.data?.job) ? INTERVALO_MS : false),
        retry,
    });
}

/**
 * As notas, em dois pedidos: o primeiro diz o que existe (`inicio`), e com ele `montar` escolhe filtro e colunas.
 * Enquanto um pedido novo não chega, `dados` continua com o anterior, junto do pedido que o trouxe: assim o
 * cabeçalho nunca mostra uma coluna que as linhas ainda não têm.
 */
export function useNotas(id: number, ativa: boolean, montar: (inicio: PaginaDeNotas) => FiltroNotas) {
    const cache = useQueryClient();
    const inicio = useQuery({
        queryKey: ["conciliacoes", id, "notas", "inicio"],
        queryFn: () => fetchNotas(id, { page: 1 }),
        enabled: ativa,
        retry,
    });
    const pedido = inicio.data && montar(inicio.data);
    const chave = (p?: FiltroNotas) => ["conciliacoes", id, "notas", p];
    const lista = useQuery({
        queryKey: chave(pedido),
        queryFn: async () => {
            const pagina = await fetchNotas(id, pedido!);
            if (pagina.totalPages === 0 || pagina.page <= pagina.totalPages) return { pedido: pedido!, pagina };
            // Além do fim (endereço antigo): vale a última. A página vazia não sai daqui, porque a tela diria que
            // não há nota nenhuma. O cache é para quando o endereço for corrigido.
            const ultima = { ...pedido!, page: pagina.totalPages };
            const dados = { pedido: ultima, pagina: await fetchNotas(id, ultima) };
            cache.setQueryData(chave(ultima), dados);
            return dados;
        },
        enabled: ativa && !!pedido,
        placeholderData: keepPreviousData,
        retry,
    });
    return {
        inicio: inicio.data,
        /** O que o endereço pede agora. `dados` pode ainda ser do pedido anterior. */
        pedido,
        dados: lista.data,
        erro: inicio.error ?? lista.error,
        atualizando: lista.isPlaceholderData,
        tentarDeNovo: () => (inicio.data ? lista : inicio).refetch(),
    };
}

const SEGUIDAS_MS = 150;

/** O valor de agora. Se ele muda várias vezes seguidas, a primeira passa na hora, e depois só a última. */
function useSemPressa<T>(valor: T): T {
    const [parado, setParado] = useState(valor);
    const ultima = useRef(-Infinity);
    useEffect(() => {
        const seguida = performance.now() - ultima.current < SEGUIDAS_MS;
        ultima.current = performance.now();
        if (!seguida) return setParado(valor);
        const espera = setTimeout(() => setParado(valor), SEGUIDAS_MS);
        return () => clearTimeout(espera);
    }, [valor]);
    return parado;
}

/**
 * O detalhe de uma nota. `dados` é sempre o de `notaId`, ou nada: enquanto ele não chega, o da nota anterior não
 * aparece no lugar. Quem segura a seta passa por muitas notas, e só a última é pedida.
 */
export function useNota(id: number, notaId: string, colunas: { colunasA?: string[]; colunasB?: string[] }) {
    const pedida = useSemPressa(notaId);
    const nota = useQuery({
        queryKey: ["conciliacoes", id, "nota", pedida, colunas],
        queryFn: () => fetchNota(id, pedida, colunas),
        enabled: pedida === notaId,
        retry,
    });
    const chegou = pedida === notaId;
    return {
        dados: chegou ? nota.data : undefined,
        erro: chegou ? nota.error : null,
        tentarDeNovo: () => nota.refetch(),
    };
}
