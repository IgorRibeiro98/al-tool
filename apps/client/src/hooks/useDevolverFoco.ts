import { useRef } from "react";

/**
 * Para as listas em que se exclui: vai no elemento de cada linha que deve receber o foco quando a linha ao lado é
 * excluída, e no botão que sobra, antes da lista, quando ela fica vazia. `<Link {...FOCO_DA_LISTA}>`
 */
export const FOCO_DA_LISTA = { "data-foco-da-lista": "" } as const;

const marcados = () => [...document.querySelectorAll<HTMLElement>("[data-foco-da-lista]")];
const vemAntes = (elemento: Node, de: Node) => !!(elemento.compareDocumentPosition(de) & Node.DOCUMENT_POSITION_FOLLOWING);

/** Guarda o lugar de `elemento` na lista. Depois, diz quem ficou nele; se era o último, o anterior. */
export function lugarNaLista(elemento: Node) {
    // Do mais perto ao mais longe.
    const anteriores = marcados().filter((e) => vemAntes(e, elemento)).reverse();
    return () => {
        const anterior = anteriores.find((e) => e.isConnected);
        const agora = marcados();
        return agora[anterior ? agora.indexOf(anterior) + 1 : 0] ?? anterior;
    };
}

/**
 * Para o `Content` de um diálogo ou painel aberto por estado: ao fechar, o foco volta a quem abriu.
 * O Radix só faz isso quando o diálogo tem um Trigger próprio. Se quem abriu não existe mais, porque a linha foi
 * apagada, o foco vai para o lugar dela na lista, se a lista usa `FOCO_DA_LISTA`; senão, para o `main`.
 * Uma lista deve esperar a própria atualização dentro do `aoConfirmar`; senão o foco volta a uma linha que vai sumir.
 */
export function useDevolverFoco() {
    const quemAbriu = useRef<HTMLElement | null>(null);
    /** Nulo fora de uma lista. */
    const noLugarDeQuemAbriu = useRef<ReturnType<typeof lugarNaLista> | null>(null);

    return {
        onOpenAutoFocus: () => {
            const ativo = document.activeElement as HTMLElement | null;
            // Item de menu some quando o menu fecha: o foco volta ao botão do menu.
            const menu = ativo?.closest("[role=menu]");
            const abriu = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : ativo;
            quemAbriu.current = abriu;
            noLugarDeQuemAbriu.current = abriu && marcados().length > 0 ? lugarNaLista(abriu) : null;
        },
        onCloseAutoFocus: (evento: Event) => {
            evento.preventDefault();
            const naLista = () => noLugarDeQuemAbriu.current?.() ?? document.querySelector("main");
            const destino = quemAbriu.current?.isConnected ? quemAbriu.current : naLista();
            destino?.focus();
        },
    };
}
