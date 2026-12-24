import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { naoExiste, retry } from "@/hooks/useNotas";
import { getRun, isRunActive, listRuns, type AtribuicaoRun } from "@/services/atribuicaoService";

/** Todas, sem páginas: poucas ficam na fila ao mesmo tempo. */
const TODAS = 1000;

/** Como ela terminou; nada, se foi excluída. */
const comoTerminou = async (id: number) => {
    try {
        return [(await getRun(id)).data];
    } catch (erro) {
        if (naoExiste(erro)) return [];
        throw erro;
    }
};

/**
 * Com um filtro ligado, a que termina sai da lista, ou nem estava nela. Aqui vêm as que estão na fila ou rodando e as
 * que deixaram de estar. `naLista`: as que a tela mostra, que também contam como vistas.
 */
export function useEmCurso(queryKey: readonly unknown[], comFiltro: boolean, naLista: AtribuicaoRun[], intervalo: number | false) {
    const vistas = useRef(new Set<number>());
    const jaTerminaram = useRef<AtribuicaoRun[]>([]);
    useEffect(() => {
        for (const { id, status } of naLista) {
            if (isRunActive(status)) vistas.current.add(id);
            else if (!comFiltro) vistas.current.delete(id); // a lista já disse como ela terminou
        }
    }, [naLista, comFiltro]);

    const { data } = useQuery({
        queryKey,
        queryFn: async () => {
            // A fila primeiro: a que começa a rodar entre os dois pedidos aparece no segundo.
            const naFila = (await listRuns(1, TODAS, "PENDING")).data.data;
            const rodando = (await listRuns(1, TODAS, "RUNNING")).data.data;
            const ativas = new Map([...naFila, ...rodando].map((run) => [run.id, run]));
            const sairam = [...vistas.current].filter((id) => !ativas.has(id));
            const terminadas = (await Promise.all(sairam.map(comoTerminou))).flat();
            // Entre um pedido e outro, uma ainda podia estar rodando: ela continua sendo procurada.
            vistas.current = new Set([...ativas.values(), ...terminadas].filter((r) => isRunActive(r.status)).map((r) => r.id));
            // As que terminaram ficam: a tela pode não chegar a desenhar cada resposta.
            jaTerminaram.current = [...jaTerminaram.current.filter((r) => !ativas.has(r.id) && !sairam.includes(r.id)), ...terminadas];
            return [...ativas.values(), ...jaTerminaram.current];
        },
        enabled: comFiltro,
        staleTime: 0,
        gcTime: 0,
        // Mais uma vez depois da última, que é quando se sabe como ela terminou.
        refetchInterval: ({ state }) => intervalo || (state.data?.some((r) => isRunActive(r.status)) ? 2000 : false),
        retry,
    });
    return data;
}
