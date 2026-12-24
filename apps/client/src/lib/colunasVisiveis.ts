import type { Coluna } from "@/services/notasService";

export type EscolhaDeColunas = { a: string[]; b: string[] };

/** Colunas por lado, fora a de valor, conforme a largura da janela. */
export function quantasCabem(largura: number): number {
    if (largura < 1000) return 2;
    return largura <= 1400 ? 3 : 5;
}

/**
 * As marcadas de um lado, na ordem em que foram escolhidas. A escolha pode ter colunas de outra base: elas são
 * ignoradas e, se não sobra nenhuma, valem as `padrao`. Escolha vazia é de quem desmarcou todas.
 */
export function colunasMarcadas(todas: Coluna[], escolhidas: string[] | null): string[] {
    const existem = escolhidas?.filter((nome) => todas.some((c) => c.nome === nome)) ?? [];
    const vale = existem.length > 0 || escolhidas?.length === 0;
    return vale ? existem : todas.filter((c) => c.padrao).map((c) => c.nome);
}

/** As colunas de um lado da tabela, na ordem de `todas`. Quando não cabem todas, saem as últimas escolhidas. */
export function colunasVisiveis(todas: Coluna[], escolhidas: string[] | null, cabem: number): Coluna[] {
    const ficam = colunasMarcadas(todas, escolhidas).slice(0, cabem);
    return todas.filter((c) => ficam.includes(c.nome));
}

/** A escolha depois de marcar ou desmarcar `nome`. As que não estão à vista continuam nela. */
export function trocarColuna(todas: Coluna[], escolhidas: string[] | null, nome: string): string[] {
    const marcadas = colunasMarcadas(todas, escolhidas);
    const novas = marcadas.includes(nome) ? marcadas.filter((n) => n !== nome) : [...marcadas, nome];
    // Só as de outra base seriam o mesmo que nenhuma escolha, e as de saída voltariam.
    if (novas.length === 0) return [];
    return [...(escolhidas ?? []).filter((n) => !todas.some((c) => c.nome === n)), ...novas];
}

/** Marca como `padrao` as primeiras colunas da base até dar `ate`, menos as de valor, que a tabela já tem. */
export function completarPadrao(todas: Coluna[], ate: number): Coluna[] {
    let faltam = ate - todas.filter((c) => c.padrao).length;
    return todas.map((c) => (c.padrao || c.monetaria || faltam-- <= 0 ? c : { ...c, padrao: true }));
}

const chave = (regraId: number) => `colunas:${regraId}`;
const saoNomes = (v: unknown): v is string[] => Array.isArray(v) && v.every((n) => typeof n === "string");

/** A escolha guardada neste computador para a regra de conciliação; dado corrompido → null. */
export function lerEscolha(regraId: number | null): EscolhaDeColunas | null {
    if (regraId == null) return null;
    try {
        const { a, b } = JSON.parse(localStorage.getItem(chave(regraId)) ?? "null");
        return saoNomes(a) && saoNomes(b) ? { a, b } : null;
    } catch {
        return null;
    }
}

export function gravarEscolha(regraId: number | null, escolha: EscolhaDeColunas): void {
    if (regraId == null) return;
    try {
        localStorage.setItem(chave(regraId), JSON.stringify(escolha));
    } catch (erro) {
        console.warn("A escolha de colunas não foi guardada", erro);
    }
}
