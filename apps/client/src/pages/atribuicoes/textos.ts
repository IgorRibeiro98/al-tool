import { ladoDaBase, NOME_DO_LADO, outroLado, quantasLinhas, rotuloDaBase, type Lado } from "@/lib/bases";
import { inteiro } from "@/lib/formato";
import { emLista } from "@/lib/periodo";
import { criacaoDosRepetidos } from "@/lib/repetidos";
import type { AtribuicaoRun } from "@/services/atribuicaoService";

/** O `id` do nome na linha: quem o descreve e quem põe o foco nele apontam para cá. */
export const idDoNome = (id: number) => `atribuicao-${id}`;
export const focarNome = (id: number) => document.getElementById(idDoNome(id))?.focus();

/** "CFOP e Situação": o que ela copia. */
export const tituloDe = (run: AtribuicaoRun) => emLista(run.colunas.map((c) => c.titulo)) || run.nome || `Atribuição ${run.id}`;

/** O lado que recebe as colunas. Nulo se nenhuma das duas bases existe, nem se sabe qual era. */
export function ladoDoDestino({ base_origem, base_destino }: AtribuicaoRun): Lado | null {
    if (base_destino) return ladoDaBase(base_destino);
    return base_origem ? outroLado(ladoDaBase(base_origem)) : null;
}

/** "da fiscal para a contábil" */
export function sentidoDe(run: AtribuicaoRun): string | null {
    const destino = ladoDoDestino(run);
    return destino && `da ${NOME_DO_LADO[outroLado(destino)]} para a ${NOME_DO_LADO[destino]}`;
}

/** "Achou par para 901 de 1.034 linhas". O que não se sabe não entra; sem o primeiro número, nada. */
export function fraseDoResultado({ linhas, total_destino: total }: AtribuicaoRun): string | null {
    if (linhas == null) return null;
    if (linhas > 0) return `Achou par para ${total == null ? quantasLinhas(linhas) : `${inteiro(linhas)} de ${quantasLinhas(total)}`}`;
    if (!total) return "Não achou par para nenhuma linha";
    return total === 1 ? "Não achou par para a única linha" : `Não achou par para nenhuma das ${quantasLinhas(total)}`;
}

export type Nome = {
    /** Fora da linha, onde o resto dela não está à vista: só o que for preciso para não a confundir com outra. */
    unico: string;
    /** Quando foi criada, se nada mais na linha a distingue. */
    criada?: string;
};

/** O nome dado ou as colunas; com as bases, se outra na tela tem o mesmo; se nem isso basta, quando foi criada. */
export function nomesDe(runs: AtribuicaoRun[]): Map<number, Nome> {
    const curto = (run: AtribuicaoRun) => run.nome || tituloDe(run);
    const quantos = new Map<string, number>();
    for (const run of runs) quantos.set(curto(run), (quantos.get(curto(run)) ?? 0) + 1);
    const comBases = runs.map((run) => {
        if (quantos.get(curto(run)) === 1) return { ...run, nome: curto(run) };
        const { base_origem: de, base_destino: para } = run;
        const bases = [de && `de ${rotuloDaBase(de)}`, para && `para ${rotuloDaBase(para)}`].filter(Boolean).join(" ");
        return { ...run, nome: [curto(run), bases].filter(Boolean).join(", ") };
    });
    const criadas = criacaoDosRepetidos(comBases);
    return new Map(
        comBases.map(({ id, nome }) => {
            const criada = criadas.get(id);
            return [id, { unico: criada ? `${nome}, criada em ${criada}` : nome, criada }];
        }),
    );
}

/** O que é dito em voz alta quando ela acaba. */
export function fimDaAtribuicao(run: AtribuicaoRun): string {
    const nome = run.nome || tituloDe(run);
    if (run.status === "FAILED") return `${nome} não rodou`;
    return [`${nome} terminou`, fraseDoResultado(run)].filter(Boolean).join(". ");
}
