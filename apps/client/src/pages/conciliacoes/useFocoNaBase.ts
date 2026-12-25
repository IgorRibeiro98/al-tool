import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * O que grava nomes ou copia o formato pode sair da tela com o foco. Aí, ele vai para o **Ver** da linha recolhida da
 * mesma base ou, se não há linha, para a caixa da base. Na tela da própria base, vai para a página. Só vale depois de
 * chamada a função devolvida. `semRolar`: o que a pessoa quer ver está onde ela clicou.
 */
export function useFocoNaBase(elemento: RefObject<HTMLElement>, semRolar = false) {
    const gravou = useRef(false);
    useEffect(() => {
        const daBase = elemento.current?.closest("[data-base]");
        return () => {
            if (!gravou.current || document.activeElement !== document.body) return;
            const destino = daBase
                ? (daBase.querySelector<HTMLElement>("[data-ver]") ?? daBase.querySelector<HTMLElement>("[role=checkbox]"))
                : document.querySelector("main");
            destino?.focus({ preventScroll: semRolar });
        };
    }, [elemento, semRolar]);
    return useCallback(() => {
        gravou.current = true;
    }, []);
}
