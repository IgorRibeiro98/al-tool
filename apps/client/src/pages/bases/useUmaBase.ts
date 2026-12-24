import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { basesQueryKey, useBasesQuery } from "@/hooks/useBases";
import { podeExistir, retry } from "@/hooks/useNotas";
import { getBase } from "@/services/baseService";

/**
 * Uma base, com o que se sabe de mais novo dela. Enquanto o arquivo é lido, quem se atualiza é a lista, pelo
 * LeitorAutomatico: esta tela não pergunta de tempos em tempos.
 */
export function useUmaBase(id: number) {
    const { data: bases, dataUpdatedAt: listaEm } = useBasesQuery();
    const { data, dataUpdatedAt, error, refetch } = useQuery<Base>({
        queryKey: [...basesQueryKey, id],
        queryFn: async () => (await getBase(id)).data,
        enabled: podeExistir(id),
        // Pode ter sido excluída noutra janela enquanto esta estava atrás.
        refetchOnWindowFocus: true,
        retry,
    });
    const naLista = bases?.find((b) => b.id === id);
    const listaMaisNova = listaEm > dataUpdatedAt;

    // A lista já não a tem: quem diz se ela existe é o servidor.
    const sumiu = !!data && !!bases && listaMaisNova && !naLista;
    useEffect(() => {
        if (sumiu) void refetch();
    }, [sumiu, listaEm, refetch]);

    return { base: listaMaisNova && naLista ? naLista : data, erro: error, tentarDeNovo: refetch };
}
