import { useEffect } from "react";

const recusar = (e: DragEvent) => {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "none";
};

/** Arquivo solto fora da área tracejada: sem isto, ele abriria no lugar do app. */
export function useSoltoFora() {
    useEffect(() => {
        window.addEventListener("dragover", recusar);
        window.addEventListener("drop", recusar);
        return () => {
            window.removeEventListener("dragover", recusar);
            window.removeEventListener("drop", recusar);
        };
    }, []);
}
