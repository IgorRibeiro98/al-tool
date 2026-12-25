import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * O que grava nomes pode sair da tela com o foco. Aí, ele vai para o **Ver** da linha recolhida da mesma base ou, se
 * não há linha, para a caixa da base. Só vale depois de chamada a função devolvida.
 */
export function useFocoNaBase(elemento: RefObject<HTMLElement>) {
    const gravou = useRef(false);
    useEffect(() => {
        const daBase = elemento.current?.closest("[data-base]");
        return () => {
            if (!gravou.current || document.activeElement !== document.body) return;
            const destino = daBase?.querySelector<HTMLElement>("[data-ver]") ?? daBase?.querySelector<HTMLElement>("[role=checkbox]");
            destino?.focus();
        };
    }, [elemento]);
    return useCallback(() => {
        gravou.current = true;
    }, []);
}
