import type { Coluna } from "@/services/notasService";

export type EscolhaDeColunas = { a: string[]; b: string[] };

/** Colunas por lado, fora a de valor, conforme a largura da janela. */
export function quantasCabem(largura: number): number {
    if (largura < 1000) return 2;
    return largura <= 1400 ? 3 : 5;
}

/**
 * As colunas de um lado da tabela, na ordem de `todas`. A escolha pode ter colunas de outra base: elas são
 * ignoradas e, se não sobra nenhuma, valem as `padrao`. Escolha vazia é de quem desmarcou todas.
 */
export function colunasVisiveis(todas: Coluna[], escolhidas: string[] | null, cabem: number): Coluna[] {
    const existem = todas.filter((c) => escolhidas?.includes(c.nome));
    const vale = existem.length > 0 || escolhidas?.length === 0;
    return (vale ? existem : todas.filter((c) => c.padrao)).slice(0, cabem);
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
