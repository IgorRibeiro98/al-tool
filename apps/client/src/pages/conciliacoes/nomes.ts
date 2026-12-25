import type { Lado } from "@/lib/bases";
import type { ColunaComOutroNome, NomeConfirmado, NomesDaBase } from "@/services/nomesService";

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

/** As que alguém já confirmou. */
export const jaConferidas = (g: GrupoDeNomes): ColunaComOutroNome[] => g.colunas.filter((c) => c.situacao === "lembrada");

/** Nulo se a base é uma só. */
function emQuais({ bases }: GrupoDeNomes): string | null {
    const nomes = bases.map((b) => b.nome);
    // Cada nome já tem vírgula, antes do período.
    return nomes.length === 1 ? null : `em ${nomes.slice(0, -1).join("; ")} e ${nomes[nomes.length - 1]}`;
}

/** Sem título na regra: a base tem uma com o mesmo nome interno, e só a pessoa sabe se é ela. */
export const semTitulo = ({ coluna, usar }: ColunaComOutroNome) => usar === coluna;

export function tituloDoPainel(g: GrupoDeNomes): string {
    const colunas = porConferir(g);
    const quantas = colunas.length;
    if (colunas.some(semTitulo)) return `${quantas === 1 ? "1 coluna" : `${quantas} colunas`} para conferir ${emQuais(g) ?? "nesta base"}`;
    return `${quantas === 1 ? "1 coluna mudou" : `${quantas} colunas mudaram`} de nome ${emQuais(g) ?? "nesta base"}`;
}

export function tituloDosConferidos(g: GrupoDeNomes): string {
    const quantas = jaConferidas(g).length;
    const onde = emQuais(g);
    return `${quantas === 1 ? "1 coluna" : `${quantas} colunas`} com outro nome${onde ? ` ${onde}` : ""}, já ${quantas === 1 ? "conferida" : "conferidas"}`;
}

/** O que se tentou gravar, e por que não deu. `daLinha`: a coluna em que se clicou em Trocar, se não foi no painel. */
export type NomesRecusados = { confirmadas: NomeConfirmado[]; daLinha?: string; erro: unknown };

const eDoGrupo = (g: GrupoDeNomes, { confirmadas }: NomesRecusados) => confirmadas.some((r) => g.bases.some((b) => b.id === r.baseId));

/** O painel mostra a recusa se pergunta por todas as colunas dela. */
export const noPainel = (g: GrupoDeNomes, r: NomesRecusados) =>
    eDoGrupo(g, r) && r.confirmadas.every((c) => porConferir(g).some((x) => x.coluna === c.coluna));

/** A coluna já conferida em que a recusa aparece. */
export const naLinha = (g: GrupoDeNomes, r: NomesRecusados) => (eDoGrupo(g, r) ? jaConferidas(g).find((c) => c.coluna === r.daLinha) : undefined);

/** Todas já valem, como se pediu. */
export const jaValem = (bases: NomesDaBase[], confirmadas: NomeConfirmado[]) =>
    confirmadas.every((c) => {
        const linha = bases.find((b) => b.baseId === c.baseId)?.colunas.find((x) => x.coluna === c.coluna);
        // Confirmada com o nome da regra, não há mais o que dizer dela.
        return linha ? linha.situacao === "lembrada" && linha.usar === c.usar : c.usar === c.coluna;
    });

/** O que a pessoa escolheu nos painéis, antes de gravar: a coluna da base, por `ondeFica`. */
export type NomesEscolhidos = Record<string, string>;
export const ondeFica = (baseId: number, coluna: string) => `${baseId} ${coluna}`;

/** A coluna que o painel mostra. Uma base que entra no grupo recebe o que já foi escolhido para as outras. */
export const escolhidaPara = (g: GrupoDeNomes, { coluna, usar }: ColunaComOutroNome, escolhidos: NomesEscolhidos): string =>
    g.bases.map((b) => escolhidos[ondeFica(b.id, coluna)]).find(Boolean) ?? usar ?? "";
