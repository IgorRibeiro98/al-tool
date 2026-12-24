import { useQueries, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { retry } from "@/hooks/useNotas";
import { criacaoDosRepetidos } from "@/lib/repetidos";
import type { Gravada, Tipo } from "./tipos";
import { TIPOS } from "./tipos";

/** As listas de `/configs` vêm sozinhas; as outras, dentro de `data`. */
export const semEnvelope = <T,>(resposta: { data: unknown }) => {
    const { data } = resposta as { data: { data?: T } & T };
    return (data?.data ?? data) as T;
};

const consulta = <R extends Gravada>({ chave, buscar }: Tipo) => ({
    queryKey: [chave],
    queryFn: async () => semEnvelope<R[] | undefined>(await buscar()) ?? [],
    // Quem volta para a janela, ou para a tela, vê o que outra mudou.
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry,
});

/** As regras de um tipo, com tudo o que há em cada uma. */
export const useRegrasDoTipo = <R extends Gravada>(tipo: Tipo) => useQuery(consulta<R>(tipo));

export const useTodasAsRegras = () => useQueries({ queries: TIPOS.map((tipo) => consulta(tipo)) });

/** O mesmo em Nova conciliação: "Regra 12", para a que foi gravada sem nome. */
export const nomeDaRegra = ({ id, nome, name }: Gravada) => (nome ?? name)?.trim() || `Regra ${id}`;

type ItemDaLista = { id: number; nome: string; detalhe: string };

/** Em ordem de nome, com o que distingue as de mesmo nome e se está inativa. */
export function itensDaLista(regras: Gravada[]): ItemDaLista[] {
    const comNome = regras.map((r) => ({ ...r, nome: nomeDaRegra(r) }));
    const criadas = criacaoDosRepetidos(comNome);
    return comNome
        .sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR", { numeric: true }) || x.id - y.id)
        .map(({ id, nome, ativa }) => {
            const criada = criadas.get(id);
            const inativa = ativa != null && !ativa;
            return { id, nome, detalhe: [criada && `criada em ${criada}`, inativa && "inativa"].filter(Boolean).join(", ") };
        });
}

/** Muda a lista guardada sem esperar outra resposta: a que estava a caminho pode ter saído antes da mudança. */
export function useMudarLista<R extends Gravada>({ chave }: Tipo) {
    const cache = useQueryClient();
    return async (mudar: (regras: R[]) => R[], tambem: QueryKey[] = []) => {
        const queryKey = [chave];
        await cache.cancelQueries({ queryKey });
        cache.setQueryData<R[]>(queryKey, (regras) => mudar(regras ?? []));
        for (const outra of [queryKey, ...tambem]) void cache.invalidateQueries({ queryKey: outra });
    };
}
