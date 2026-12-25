import { useLayoutEffect, useRef } from "react";
import { lugarNaLista } from "./useDevolverFoco";

/**
 * Para a linha que sai da lista sem ninguém pedir aqui: outra janela excluiu o que ela mostrava. O foco que estava
 * nela vai para quem ficou no lugar. Na tela, e não na tabela, que também sai quando a lista esvazia.
 *
 * Devolve a função que guarda o lugar, a chamar antes de atualizar a lista, com o `id` do marcado de `FOCO_DA_LISTA`.
 */
export function useFocoDeQuemSai(lista: unknown) {
    const saida = useRef<{ marcado: HTMLElement; noLugar: ReturnType<typeof lugarNaLista> } | null>(null);

    useLayoutEffect(() => {
        if (!saida.current || saida.current.marcado.isConnected) return;
        // Fora do `body`, a pessoa já foi para outro lugar, ou está num diálogo, que cuida do foco ao fechar.
        if (document.activeElement === document.body) saida.current.noLugar()?.focus();
        saida.current = null;
    }, [lista]);

    return (id: string) => {
        const marcado = document.getElementById(id);
        if (marcado) saida.current = { marcado, noLugar: lugarNaLista(marcado) };
    };
}
