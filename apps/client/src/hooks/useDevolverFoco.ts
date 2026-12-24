import { useRef } from "react";

/**
 * Para as listas em que se exclui: vai no elemento de cada linha que deve receber o foco quando a linha ao lado é
 * excluída, e no botão que sobra, antes da lista, quando ela fica vazia. `<Link {...FOCO_DA_LISTA}>`
 */
export const FOCO_DA_LISTA = { "data-foco-da-lista": "" } as const;

const marcados = () => [...document.querySelectorAll<HTMLElement>("[data-foco-da-lista]")];
const vemAntes = (elemento: Node, de: Node) => !!(elemento.compareDocumentPosition(de) & Node.DOCUMENT_POSITION_FOLLOWING);

/**
 * Para o `Content` de um diálogo ou painel aberto por estado: ao fechar, o foco volta a quem abriu.
 * O Radix só faz isso quando o diálogo tem um Trigger próprio. Se quem abriu não existe mais, porque a linha foi
 * apagada, o foco vai para o lugar dela na lista, se a lista usa `FOCO_DA_LISTA`; senão, para o `main`.
 * Uma lista deve esperar a própria atualização dentro do `aoConfirmar`; senão o foco volta a uma linha que vai sumir.
 */
export function useDevolverFoco() {
    const quemAbriu = useRef<HTMLElement | null>(null);
    /** Os marcados que vinham antes de quem abriu, do mais perto ao mais longe. Nulo fora de uma lista. */
    const anteriores = useRef<HTMLElement[] | null>(null);

    /** A linha que ficou no lugar da que sumiu; se era a última, a anterior. */
    const noLugarDeQuemAbriu = () => {
        if (!anteriores.current) return undefined;
        const anterior = anteriores.current.find((elemento) => elemento.isConnected);
        const agora = marcados();
        return agora[anterior ? agora.indexOf(anterior) + 1 : 0] ?? anterior;
    };

    return {
        onOpenAutoFocus: () => {
            const ativo = document.activeElement as HTMLElement | null;
            // Item de menu some quando o menu fecha: o foco volta ao botão do menu.
            const menu = ativo?.closest("[role=menu]");
            const abriu = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : ativo;
            const lista = marcados();
            quemAbriu.current = abriu;
            anteriores.current = abriu && lista.length > 0 ? lista.filter((e) => vemAntes(e, abriu)).reverse() : null;
        },
        onCloseAutoFocus: (evento: Event) => {
            evento.preventDefault();
            const destino = quemAbriu.current?.isConnected ? quemAbriu.current : (noLugarDeQuemAbriu() ?? document.querySelector("main"));
            destino?.focus();
        },
    };
}
