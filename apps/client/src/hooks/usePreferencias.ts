import { useSyncExternalStore } from "react";

const LEITURA = "autoIngestEnabled";
const PAINEL = "painelNota";
/** Abaixo disto, o painel da nota aberto deixaria poucas notas à vista. */
const ALTURA_PARA_ABRIR = 860;

// Só o texto "false" desliga: quem nunca mexeu fica com a leitura ligada.
const lerLeitura = () => localStorage.getItem(LEITURA) !== "false";

function lerPainel() {
    const escolha = localStorage.getItem(PAINEL);
    return escolha ? escolha === "aberto" : window.innerHeight >= ALTURA_PARA_ABRIR;
}

function assinar(avisar: () => void) {
    window.addEventListener("storage", avisar);
    return () => window.removeEventListener("storage", avisar);
}

function assinarComAltura(avisar: () => void) {
    const parar = assinar(avisar);
    window.addEventListener("resize", avisar);
    return () => {
        parar();
        window.removeEventListener("resize", avisar);
    };
}

function gravar(chave: string, valor: string) {
    localStorage.setItem(chave, valor);
    // O navegador só avisa as outras janelas; esta precisa do aviso também.
    window.dispatchEvent(new StorageEvent("storage", { key: chave }));
}

/** Ler os arquivos assim que chegam. Mudar em um componente muda em todos. */
export function useLeituraAutomatica(): [boolean, (ligada: boolean) => void] {
    return [useSyncExternalStore(assinar, lerLeitura), (ligada) => gravar(LEITURA, String(ligada))];
}

/** O painel da nota aberto ou recolhido. Sem escolha, quem decide é a altura da janela. */
export function usePainelNota(): [boolean, (aberto: boolean) => void] {
    return [useSyncExternalStore(assinarComAltura, lerPainel), (aberto) => gravar(PAINEL, aberto ? "aberto" : "recolhido")];
}
