import { useState, type FocusEvent, type KeyboardEvent } from "react";

const chaveDe = (e: { target: EventTarget }) => (e.target as Element).closest<HTMLElement>("[data-parada]")?.dataset.parada;

/** O que cada botão da fila leva: `<button {...parada(chave)}>`. */
export type Parada = (chave: string) => { "data-parada": string; tabIndex: 0 | -1 };

/**
 * Muitos botões iguais como uma parada só do Tab: as setas andam entre eles, Home e End vão às pontas, e quem volta
 * com Tab encontra o último em que esteve. `fila` vai no elemento que os contém.
 */
export function useUmaParada(chaves: string[], [antes, depois]: ["ArrowUp", "ArrowDown"] | ["ArrowLeft", "ArrowRight"]) {
    const [ultima, setUltima] = useState<string>();
    const atual = ultima !== undefined && chaves.includes(ultima) ? ultima : chaves[0];

    const parada: Parada = (chave) => ({ "data-parada": chave, tabIndex: chave === atual ? 0 : -1 });
    const fila = {
        onFocus: (e: FocusEvent) => {
            const chave = chaveDe(e);
            if (chave !== undefined) setUltima(chave);
        },
        onKeyDown: (e: KeyboardEvent) => {
            const de = chaves.indexOf(chaveDe(e) ?? "");
            const para = { [antes]: de - 1, [depois]: de + 1, Home: 0, End: chaves.length - 1 }[e.key];
            if (de < 0 || para === undefined || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
            e.preventDefault();
            const botoes = e.currentTarget.querySelectorAll<HTMLElement>("[data-parada]");
            [...botoes].find((b) => b.dataset.parada === chaves[para])?.focus();
        },
    };
    return { parada, fila };
}
