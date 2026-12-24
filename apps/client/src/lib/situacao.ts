import { inteiro } from "./formato";

export type Situacao = "dif" | "nao" | "nav" | "conc";
export type Contagem = Record<Situacao, number>;

/** Da que pede ação à resolvida. É a ordem de toda lista, barra e filtro. */
export const SITUACOES: ReadonlyArray<{ id: Situacao; nome: string }> = [
    { id: "dif", nome: "Com diferença" },
    { id: "nao", nome: "Não encontrado" },
    { id: "nav", nome: "Não avaliado" },
    { id: "conc", nome: "Conciliado" },
];

const CONTADAS: Record<Situacao, { uma: string; varias: string }> = {
    dif: { uma: "com diferença", varias: "com diferença" },
    nao: { uma: "não encontrada", varias: "não encontradas" },
    nav: { uma: "não avaliada", varias: "não avaliadas" },
    conc: { uma: "conciliada", varias: "conciliadas" },
};

/** "143 com diferença"; "1 não encontrada" */
export function quantasNotas(situacao: Situacao, n: number): string {
    return `${inteiro(n)} ${n === 1 ? CONTADAS[situacao].uma : CONTADAS[situacao].varias}`;
}

/** Pendente é tudo o que não é Conciliado. */
export function pendentes(c: Contagem): number {
    return c.dif + c.nao + c.nav;
}

export function totalDeNotas(c: Contagem): number {
    return pendentes(c) + c.conc;
}

/**
 * Por que a nota está ali, a partir do grupo gravado pelo motor (`domain/constants.py`).
 * `lados` diz em que base a nota existe; `nomeDaChave`, por qual chave ela casou.
 */
export function motivo(
    grupo: string | null,
    lados: { a: boolean; b: boolean },
    nomeDaChave?: string | null,
): string {
    const casouPor = nomeDaChave ? ` Casou por ${nomeDaChave}.` : "";
    switch (grupo) {
        case "Encontrado com diferença, BASE A MAIOR":
        case "Encontrado com diferença, BASE B MAIOR":
            return `A nota bate, o valor não.${casouPor}`;
        case "Conciliado":
            return `A nota e o valor batem.${casouPor}`;
        case "Diferença Imaterial":
            return "A diferença está dentro do valor aceito na regra.";
        case "Não encontrado":
            return lados.a ? "Só existe na contábil." : "Só existe na fiscal.";
        case "Sem chave":
            return "Falta o dado da chave nesta linha.";
        case "Documentos estornados":
            return "Cita um estorno, mas não achou o par que zera.";
        case "Conciliado_Estorno":
            return "Estornada: soma zero com o par.";
        case "NF Cancelada":
            return "Nota cancelada na base fiscal.";
        case "Valor ilegível":
            return "O valor não é um número.";
        default:
            return grupo || "Nenhuma etapa desta rodada marcou esta linha.";
    }
}

/**
 * O que a tabela põe no lugar do lado que a nota não tem. "Só existe" vale apenas para quem foi procurado do outro
 * lado: as outras ficaram fora da comparação, e o que se sabe delas é por quê.
 */
export function semLado(grupo: string | null, existeEm: "a" | "b"): string {
    switch (grupo) {
        case "Não encontrado":
            return existeEm === "a" ? "só existe na contábil" : "só existe na fiscal";
        case "Conciliado_Estorno":
            return "estornada";
        case "Documentos estornados":
            return "estorno sem par";
        case "NF Cancelada":
            return "cancelada";
        case "Valor ilegível":
            return "valor ilegível";
        case "Sem chave":
            return "sem o dado da chave";
        default:
            return grupo || "sem marca";
    }
}
