import type { Lado } from "@/lib/bases";
import type { ColunaComOutroNome, NomesDaBase } from "@/services/nomesService";

/** As bases de um lado em que mudaram os mesmos nomes: são uma pergunta só. */
export type GrupoDeNomes = { lado: Lado; bases: Array<{ id: number; nome: string }>; colunas: ColunaComOutroNome[] };

const semExemplos = ({ sugestoes, ...coluna }: ColunaComOutroNome) => ({ ...coluna, sugestoes: sugestoes.map((s) => [s.coluna, s.titulo]) });

/** Juntas se só os exemplos diferem; aí, valem os da primeira. */
export function agrupar(bases: NomesDaBase[]): GrupoDeNomes[] {
    const grupos = new Map<string, GrupoDeNomes>();
    for (const { lado, baseId, base, colunas } of bases) {
        const mudanca = JSON.stringify([lado, colunas.map(semExemplos)]);
        const grupo = grupos.get(mudanca) ?? { lado, bases: [], colunas };
        grupo.bases.push({ id: baseId, nome: base });
        grupos.set(mudanca, grupo);
    }
    return [...grupos.values()];
}

/** As reconhecidas e as a escolher. */
export const porConferir = (g: GrupoDeNomes): ColunaComOutroNome[] => g.colunas.filter((c) => c.situacao !== "lembrada");

export function tituloDoPainel(g: GrupoDeNomes): string {
    const quantas = porConferir(g).length;
    const nomes = g.bases.map((b) => b.nome);
    // Cada nome já tem vírgula, antes do período.
    const onde = nomes.length === 1 ? "nesta base" : `em ${nomes.slice(0, -1).join("; ")} e ${nomes[nomes.length - 1]}`;
    return `${quantas === 1 ? "1 coluna mudou" : `${quantas} colunas mudaram`} de nome ${onde}`;
}

/** O que a pessoa escolheu nos painéis, antes de gravar: a coluna da base, por `ondeFica`. */
export type NomesEscolhidos = Record<string, string>;
export const ondeFica = (baseId: number, coluna: string) => `${baseId} ${coluna}`;

/** A coluna que o painel mostra. Uma base que entra no grupo recebe o que já foi escolhido para as outras. */
export const escolhidaPara = (g: GrupoDeNomes, { coluna, usar }: ColunaComOutroNome, escolhidos: NomesEscolhidos): string =>
    g.bases.map((b) => escolhidos[ondeFica(b.id, coluna)]).find(Boolean) ?? usar ?? "";
