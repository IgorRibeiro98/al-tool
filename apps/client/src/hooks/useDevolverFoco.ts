import { useRef } from "react";

/**
 * Para o `Content` de um diálogo ou painel aberto por estado: ao fechar, o foco volta a quem abriu.
 * O Radix só faz isso quando o diálogo tem um Trigger próprio. Se quem abriu não existe mais, porque a linha foi
 * apagada, o foco vai para o `main`.
 * Uma lista deve esperar a própria atualização dentro do `aoConfirmar`; senão o foco volta a uma linha que vai sumir.
 */
export function useDevolverFoco() {
    const quemAbriu = useRef<HTMLElement | null>(null);
    return {
        onOpenAutoFocus: () => {
            const ativo = document.activeElement as HTMLElement | null;
            // Item de menu some quando o menu fecha: o foco volta ao botão do menu.
            const menu = ativo?.closest("[role=menu]");
            quemAbriu.current = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : ativo;
        },
        onCloseAutoFocus: (evento: Event) => {
            evento.preventDefault();
            const destino = quemAbriu.current?.isConnected ? quemAbriu.current : document.querySelector("main");
            destino?.focus();
        },
    };
}
