/** O navegador se recusa a ler um arquivo que mudou no disco depois de escolhido. Basta um byte, para não carregar um grande inteiro. */
const dariaParaLer = (arquivo: File) =>
    new Promise<boolean>((responder) => {
        const leitor = new FileReader();
        leitor.addEventListener("load", () => responder(true));
        leitor.addEventListener("error", () => responder(false));
        // O apagado diz que tem tamanho 0, e um pedaço dele se deixaria ler, vazio.
        leitor.readAsArrayBuffer(arquivo.size > 0 ? arquivo.slice(0, 1) : arquivo);
    });

/** Quais mudaram ou saíram do lugar desde que chegaram à tela. */
export async function ilegiveis(arquivos: File[]): Promise<File[]> {
    const legiveis = await Promise.all(arquivos.map(dariaParaLer));
    return arquivos.filter((_, i) => !legiveis[i]);
}
