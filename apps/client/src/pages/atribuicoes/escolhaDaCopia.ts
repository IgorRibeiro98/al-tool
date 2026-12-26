import { falhaDaLeitura, importacaoDasRepetidas, lendo, linhasDaBase, LADOS, NOME_DO_LADO, outroLado, quantasLinhas, rotuloDaBase, type Lado } from "@/lib/bases";
import { emLista } from "@/lib/periodo";
import { basesDoLado } from "../conciliacoes/basesDaNova";
import type { ChaveCadastrada } from "../regras/chavesCadastradas";

/**
 * `nome`: o interno. `de`: da sem título, a leitura da base em que foi escolhida. Em outra, a de mesmo nome interno pode
 * ser outra coluna.
 */
export type Coluna = { nome: string; titulo: string; de?: string };

export const ehAMesma = (x: Coluna, y: Coluna) => x.nome === y.nome && x.de === y.de;

export type Modo = "OVERWRITE" | "ONLY_EMPTY";

/** O que a pessoa escolheu. Fica na entrada do histórico, para quem sai (criar uma chave, importar uma base) e volta. */
export type Escolha = {
    /** O lado que recebe as colunas. */
    destino: Lado;
    bases: Record<Lado, number | null>;
    /** O lado cuja base entrou sozinha, por ser a única do período da outra. */
    proposta: Lado | null;
    /** Os pares, na ordem em que se procura por eles. Nulo enquanto não há: entra a única que serve. */
    chaves: number[] | null;
    /** A que está aí entrou por ser a única que serve. */
    sozinha: boolean;
    /** Na ordem em que foram marcadas, com o título que tinham: a base de agora pode não ter mais uma delas. */
    colunas: Coluna[];
    modo: Modo;
    gravar: boolean;
    nome: string;
    /** O identificador de cada pedido já enviado: repetido, mesmo depois de outro, não cria outra cópia. */
    envios: Record<string, string>;
};

export const DE_SAIDA: Escolha = {
    destino: "a",
    bases: { a: null, b: null },
    proposta: null,
    chaves: null,
    sozinha: false,
    colunas: [],
    modo: "OVERWRITE",
    gravar: true,
    nome: "",
    envios: {},
};

/** Por que a base não serve agora. As colunas dela precisam estar aqui para serem escolhidas. */
export function impedimento(b: Base): string | null {
    if (lendo(b)) return "O arquivo dela está sendo lido. Espere terminar.";
    if (b.tabela_sqlite) return null;
    return b.ingest_status === "FAILED" ? falhaDaLeitura(b) : "O arquivo ainda não foi lido. Abra Bases para ler.";
}

/** Para o campo: do período mais novo ao mais antigo, com as linhas ou o motivo de não servir. */
export function opcoesDeBase(bases: Base[], lado: Lado) {
    const importadas = importacaoDasRepetidas(bases);
    return basesDoLado(bases, lado).map((b) => {
        const linhas = linhasDaBase(b);
        const importada = importadas.get(b.id);
        const motivo = impedimento(b);
        const detalhe = [linhas != null && quantasLinhas(linhas), importada && `importada em ${importada}`].filter(Boolean).join(", ");
        return { valor: String(b.id), texto: rotuloDaBase(b), detalhe: motivo ?? detalhe, desabilitada: !!motivo };
    });
}

const periodoDe = (b: Base) => b.periodoChave || b.periodo?.trim() || null;

/** Escolhe a base de um lado e, se a pessoa não escolheu a do outro, propõe a única do mesmo período. */
export function comABase(antes: Escolha, bases: Base[], lado: Lado, id: number): Escolha {
    const outro = outroLado(lado);
    // Quem não escolheu nenhuma recomeça com a que serve às bases de agora.
    const nova = { ...antes, bases: { ...antes.bases, [lado]: id }, chaves: antes.chaves?.length && !antes.sozinha ? antes.chaves : null, sozinha: false };
    if (antes.bases[outro] != null && antes.proposta !== outro) return { ...nova, proposta: null };
    const periodo = periodoDe(bases.find((b) => b.id === id)!);
    const doPeriodo = basesDoLado(bases, outro).filter((b) => periodo && periodoDe(b) === periodo && !impedimento(b));
    const unica = doPeriodo.length === 1 ? doPeriodo[0].id : null;
    return { ...nova, bases: { ...nova.bases, [outro]: unica }, proposta: unica == null ? null : outro };
}

/** As colunas que cada lado do par usa. */
export const colunasDoPar = (par: ChaveCadastrada): Record<Lado, string[]> => ({ a: par.contabil_key?.columns ?? [], b: par.fiscal_key?.columns ?? [] });

export const usaAsMesmas = (x: Record<Lado, string[]>, y: Record<Lado, string[]>) => JSON.stringify([x.a, x.b]) === JSON.stringify([y.a, y.b]);

/** "Valor e CFOP com Valor e CFOP" */
export const comparacao = (colunas: Record<Lado, string[]>, titulo: Titulo) =>
    LADOS.map((lado) => emLista(colunas[lado].map((c) => titulo(lado, c) ?? c)) || "nenhuma coluna").join(" com ");

/** De cada lado, as colunas da tabela, se já se sabe quais são. */
export type Existentes = Record<Lado, string[] | undefined>;

/** Nulo enquanto uma base que pode dizer o título ainda não respondeu. */
export type Titulo = (lado: Lado, coluna: string) => string | null;

const quantas = (n: number) => `${n} ${n === 1 ? "coluna" : "colunas"}`;

/**
 * Por que o par não serve a estas bases. Nulo se serve, ou se ainda não se sabe. Ao contrário da conciliação, a cópia não
 * cria a ABS nem a Inverter que a chave cita: a coluna tem de estar na tabela.
 */
export function porQueNaoServe(par: ChaveCadastrada, existentes: Existentes, titulo: Titulo): string | null {
    const { a, b } = colunasDoPar(par);
    if (!a.length && !b.length) return "Faltam os dois lados";
    if (!a.length || !b.length) return `Falta o lado ${NOME_DO_LADO[a.length ? "b" : "a"]}`;
    if (a.length !== b.length) return `São ${quantas(a.length)} na contábil e ${b.length} na fiscal`;
    const faltas = (["a", "b"] as const).flatMap((lado) => {
        const tem = existentes[lado];
        const faltam = tem ? { a, b }[lado].filter((c) => !tem.includes(c)) : [];
        if (faltam.length === 0) return [];
        const titulos = faltam.map((c) => titulo(lado, c));
        const quais = titulos.includes(null) ? "todas as colunas dela" : `${faltam.length === 1 ? "a coluna" : "as colunas"} ${emLista(titulos as string[])}`;
        return `A ${NOME_DO_LADO[lado]} não tem ${quais}`;
    });
    return faltas.join(". ") || null;
}
