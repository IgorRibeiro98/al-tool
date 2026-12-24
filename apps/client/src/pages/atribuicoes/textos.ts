import { BASE_DO_LADO, ladoDaBase, NOME_DO_LADO, outroLado, quantasLinhas, rotuloDaBase, type Lado } from "@/lib/bases";
import { inteiro } from "@/lib/formato";
import { emLista } from "@/lib/periodo";
import { criacaoDosRepetidos } from "@/lib/repetidos";
import type { AtribuicaoRun } from "@/services/atribuicaoService";

/** O `id` do nome na linha: quem o descreve e quem põe o foco nele apontam para cá. */
export const idDoNome = (id: number) => `atribuicao-${id}`;
export const focarNome = (id: number) => document.getElementById(idDoNome(id))?.focus();

/** O estado de quem sai da lista: ao voltar, ela está como ficou, com o filtro. */
export const DA_LISTA = { daLista: true };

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

/** O que ela está fazendo. */
export function etapaDe(run: AtribuicaoRun) {
    const destino = ladoDoDestino(run);
    if (run.pipeline_stage === "casando") return "Procurando o par de cada linha";
    if (run.pipeline_stage === "gravando") return `Gravando na ${destino ? BASE_DO_LADO[destino] : "base de destino"}`;
    return "Preparando as bases";
}

/** A que falta para ela rodar, se alguma falta: "A base fiscal". */
export function baseQueFalta(run: AtribuicaoRun): string | null {
    const destino = ladoDoDestino(run);
    const semOrigem = !run.base_origem || run.base_origem.excluida;
    const semDestino = !run.base_destino || run.base_destino.excluida;
    if (!semOrigem && !semDestino) return null;
    if ((semOrigem && semDestino) || !destino) return "As bases foram excluídas";
    const origem = run.base_origem ? ladoDaBase(run.base_origem) : outroLado(destino);
    return `A ${BASE_DO_LADO[semOrigem ? origem : destino]} foi excluída`;
}

export const porQueNaoRodou = (run: AtribuicaoRun) => run.erro || "A cópia parou sem dizer o motivo.";

type ChaveDaCopia = NonNullable<AtribuicaoRun["keys"]>[number];
/** O nome que a pessoa deu; sem ele, o lugar da chave. O nome interno não diz nada a ninguém. */
export const nomeDaChave = ({ nome }: ChaveDaCopia, lugar: number) => nome || `${lugar + 1}ª chave`;

const CABEM_NO_TITULO = 4;
/** Como `tituloDe`, para o alto da tela: com muitas colunas, as primeiras e quantas faltam. */
export function tituloCurtoDe(run: AtribuicaoRun): string {
    const titulos = run.colunas.map((c) => c.titulo);
    if (titulos.length <= CABEM_NO_TITULO + 1) return tituloDe(run);
    return `${titulos.slice(0, CABEM_NO_TITULO).join(", ")} e mais ${titulos.length - CABEM_NO_TITULO} colunas`;
}

/** "Da fiscal Livro de Entradas, 11/2025, para a contábil Razão 223, 11/2025." */
export function deOndeParaOnde(run: AtribuicaoRun): string | null {
    const destino = ladoDoDestino(run);
    if (!destino) return null;
    const lado = (base: AtribuicaoRun["base_origem"], qual: Lado) => (base ? `${NOME_DO_LADO[qual]} ${rotuloDaBase(base)}` : `${NOME_DO_LADO[qual]}, que foi excluída`);
    return `Da ${lado(run.base_origem, outroLado(destino))}, para a ${lado(run.base_destino, destino)}.`;
}

/** Se o que foi copiado está na base. Nulo se não rodou, ou se não havia o que copiar. */
export function ondeGravou({ status, linhas, update_original_base, ...run }: AtribuicaoRun): string | null {
    const destino = ladoDoDestino(run as AtribuicaoRun);
    if (status !== "DONE" || linhas === 0 || !destino) return null;
    const base = BASE_DO_LADO[destino];
    if (!update_original_base) return `Só no resultado: a ${base} não mudou.`;
    if (!run.base_destino || run.base_destino.excluida) return `A ${base} foi excluída depois.`;
    if (run.base_destino.relida) return `Gravada na ${base}, que foi lida de novo depois: a cópia não está mais nela.`;
    return `Gravada na ${base}.`;
}

/** Sem par nenhum, o que a cópia ainda assim fez: gravando, a base ganha as colunas que não tinha. */
export function semNadaCopiado(run: AtribuicaoRun): string {
    const destino = ladoDoDestino(run);
    const criadas = run.colunas.filter((c) => run.colunas_criadas?.includes(c.nome)).map((c) => c.titulo);
    const base = run.base_destino;
    if (criadas.length === 0 || !destino || !base || base.excluida || base.relida) return "Nada foi copiado.";
    const quais = criadas.length === 1 ? "uma coluna vazia" : `${criadas.length} colunas vazias`;
    return `Nenhum valor foi copiado, mas a ${BASE_DO_LADO[destino]} ganhou ${quais}: ${emLista(criadas)}.`;
}

/** As que ficaram fora da tabela. */
export function semPar(run: AtribuicaoRun): string | null {
    const { linhas, total_destino: total } = run;
    const destino = ladoDoDestino(run);
    if (linhas == null || total == null || !destino || total <= linhas) return null;
    const n = total - linhas;
    const da = `da ${NOME_DO_LADO[destino]}`;
    return n === 1 ? `A outra linha ${da} não achou par e não aparece aqui.` : `As outras ${quantasLinhas(n)} ${da} não acharam par e não aparecem aqui.`;
}
