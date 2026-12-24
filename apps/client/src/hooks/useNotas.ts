import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { shouldPollJob } from "@/lib/conciliacaoStatus";
import { getConciliacao } from "@/services/conciliacaoService";
import { fetchNotas, type FiltroNotas, type PaginaDeNotas } from "@/services/notasService";

const INTERVALO_MS = 5000;

type ErroDaApi = { response?: { status?: number; data?: { error?: string } } } | null;

export const naoExiste = (erro: unknown) => (erro as ErroDaApi)?.response?.status === 404;
export const mensagemDoErro = (erro: unknown) => (erro as ErroDaApi)?.response?.data?.error;

/** O backend é local: se ele respondeu, perguntar de novo dá a mesma resposta. */
const retry = (falhas: number, erro: unknown) => !(erro as ErroDaApi)?.response && falhas < 1;

export const podeExistir = (id: number) => Number.isInteger(id) && id > 0;

/** O job da conciliação, consultado de novo enquanto ele está na fila ou rodando. */
export function useRodada(id: number) {
    return useQuery<{ job: JobConciliacao; metrics: unknown }>({
        queryKey: ["conciliacoes", id],
        queryFn: async () => {
            const { data } = await getConciliacao(id);
            return { job: data.job, metrics: data.metrics };
        },
        enabled: podeExistir(id),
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
