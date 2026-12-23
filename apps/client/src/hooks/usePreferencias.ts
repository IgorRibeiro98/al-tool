import { useSyncExternalStore } from "react";

const CHAVE = "autoIngestEnabled";

// Só o texto "false" desliga: quem nunca mexeu fica com a leitura ligada.
const ler = () => localStorage.getItem(CHAVE) !== "false";

function assinar(avisar: () => void) {
    window.addEventListener("storage", avisar);
    return () => window.removeEventListener("storage", avisar);
}

function gravar(ligada: boolean) {
    localStorage.setItem(CHAVE, String(ligada));
    // O navegador só avisa as outras janelas; esta precisa do aviso também.
    window.dispatchEvent(new StorageEvent("storage", { key: CHAVE }));
}

/** Ler os arquivos assim que chegam. Mudar em um componente muda em todos. */
export function useLeituraAutomatica(): [boolean, (ligada: boolean) => void] {
    return [useSyncExternalStore(assinar, ler), gravar];
}
