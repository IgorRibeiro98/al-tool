import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { basesQueryKey, useBasesQuery } from "@/hooks/useBases";
import { podeExistir, retry } from "@/hooks/useNotas";
import { podeMudar } from "@/lib/bases";
import { getBase } from "@/services/baseService";

/**
 * Uma base, com o que se sabe de mais novo dela. Enquanto o arquivo é lido, ou algo em curso pode mudá-la, quem se
 * atualiza é a lista, pelo LeitorAutomatico: esta tela não pergunta de tempos em tempos.
 */
export function useUmaBase(id: number) {
    // `always`: outra janela pode ter mudado ou excluído a base há um segundo.
    const { data: bases, dataUpdatedAt: listaEm, refetch: atualizarLista } = useBasesQuery({ refetchOnWindowFocus: "always" });
    const { data, dataUpdatedAt, error, refetch } = useQuery<Base>({
        queryKey: [...basesQueryKey, id],
        queryFn: async () => (await getBase(id)).data,
        enabled: podeExistir(id),
        retry,
    });
    const naLista = bases?.find((b) => b.id === id);
    const listaMaisNova = listaEm > dataUpdatedAt;

    // A lista já não a tem: quem diz se ela existe é o servidor.
    const sumiu = !!data && !!bases && listaMaisNova && !naLista;
    useEffect(() => {
        if (sumiu) void refetch();
    }, [sumiu, listaEm, refetch]);

    // Quem acompanha o que pode mudar a base só olha a lista, e a guardada pode ser de antes de isso começar.
    const listaNaoSabe = !!data?.pode_mudar && !!naLista && !podeMudar(naLista);
    useEffect(() => {
        if (listaNaoSabe) void atualizarLista();
    }, [listaNaoSabe, dataUpdatedAt, atualizarLista]);

    return { base: listaMaisNova && naLista ? naLista : data, erro: error, tentarDeNovo: refetch };
}
