type ArquivosSoltos = { lado: BaseType; arquivos: File[] };

let soltos: ArquivosSoltos | null = null;

/** Soltos numa tela para outra abrir: um arquivo não cabe no endereço. */
export function guardarArquivos(lado: BaseType, arquivos: File[]): void {
    soltos = { lado, arquivos };
}

/** Entrega uma vez: voltar à tela de importar não pode trazer de novo o que já foi importado. */
export function pegarArquivos(): ArquivosSoltos | null {
    const entrega = soltos;
    soltos = null;
    return entrega;
}
