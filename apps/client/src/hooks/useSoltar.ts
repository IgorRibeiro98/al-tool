import { useState, type DragEvent } from "react";

const temArquivo = (e: DragEvent) => e.dataTransfer.types.includes("Files");

/** Para o lugar que recebe arquivos: os `eventos` vão no elemento, e `sobre` diz que há um passando por cima. */
export function useSoltar(aoSoltar?: (arquivos: File[]) => void) {
    const [sobre, setSobre] = useState(false);
    if (!aoSoltar) return { sobre: false, eventos: undefined };

    const aoPassar = (e: DragEvent) => {
        if (!temArquivo(e)) return;
        e.preventDefault(); // sem isto o navegador recusa o arquivo
        setSobre(true);
    };
    const eventos = {
        onDragEnter: aoPassar,
        onDragOver: aoPassar,
        onDragLeave: (e: DragEvent) => {
            // Passar para um filho também dispara dragleave.
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobre(false);
        },
        onDrop: (e: DragEvent) => {
            if (!temArquivo(e)) return;
            e.preventDefault();
            setSobre(false);
            aoSoltar(Array.from(e.dataTransfer.files));
        },
    };
    return { sobre, eventos };
}
