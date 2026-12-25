/**
 * Marca no `<html>` se a última ação foi do mouse. O Radix dá o foco ao item sob o mouse, e o navegador pode
 * tratar esse foco como de teclado; com a marca, o index.css deixa só o fundo. Devolve quem desliga.
 */
export function marcarMouse() {
    const escuta = new AbortController();
    const opcoes = { capture: true, passive: true, signal: escuta.signal };
    const marcar = (mouse: boolean) => document.documentElement.toggleAttribute("data-mouse", mouse);
    for (const evento of ["pointermove", "pointerdown"]) document.addEventListener(evento, () => marcar(true), opcoes);
    document.addEventListener("keydown", () => marcar(false), opcoes);
    return () => {
        escuta.abort();
        marcar(false);
    };
}
