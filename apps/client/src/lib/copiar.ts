import type { ClipboardEvent } from "react";

/**
 * Para o `onCopy` de quem mostra números. Na tela o sinal é o U+2212, que o Excel não lê: colado, "−3,00" vira texto.
 * Sem esse sinal, a cópia é a do navegador.
 */
export function copiarSemMenosTipografico(e: ClipboardEvent) {
    const texto = String(window.getSelection() ?? "");
    if (!texto.includes("\u2212")) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", texto.replace(/\u2212/g, "-"));
}
