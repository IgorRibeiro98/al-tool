import { BASE_DO_LADO, NOME_DO_LADO, type Lado } from "@/lib/bases";
import { emLista } from "@/lib/periodo";
import type { Escolha } from "./escolhaDaCopia";

/** Um pedaço da frase. `forte`: o nome de uma coluna. */
export type Pedaco = { texto: string; forte?: boolean };

const CABEM = 6;

/** "CFOP", " e ", "Situação"; com muitas, as primeiras e quantas faltam. */
export function nomesDasColunas(titulos: string[]): Pedaco[] {
    const vistos = titulos.length > CABEM ? titulos.slice(0, CABEM - 1) : titulos;
    const mais = titulos.length - vistos.length;
    return [
        ...vistos.flatMap((texto, i): Pedaco[] => {
            const ultimo = i === vistos.length - 1 && mais === 0;
            return [...(i > 0 ? [{ texto: ultimo ? " e " : ", " }] : []), { texto, forte: true }];
        }),
        ...(mais > 0 ? [{ texto: ` e mais ${mais} colunas` }] : []),
    ];
}

type OQueVaiAcontecer = Pick<Escolha, "destino" | "modo" | "gravar"> & {
    titulos: string[];
    /** Quantas delas o destino já tem. Nulo se ainda não se sabe. */
    jaExistem: number | null;
};

/** A frase do rodapé quando não falta nada. */
export function oQueVaiAcontecer({ destino, modo, gravar, titulos, jaExistem }: OQueVaiAcontecer): Pedaco[] {
    const base = BASE_DO_LADO[destino];
    const existente = jaExistem ? `${modo === "OVERWRITE" ? "trocar" : "manter"} o que já existe` : null;
    const novas = titulos.length === 1 ? "em uma coluna nova" : `em ${titulos.length} colunas novas`;
    const resto = () => {
        if (gravar) {
            if (existente) return `, ${existente} e gravar na ${base}.`;
            return ` e gravar na ${base}${jaExistem === 0 ? `, ${novas}` : ""}.`;
        }
        return `${existente ? ` e ${existente},` : ""} só no resultado. A ${base} não muda.`;
    };
    return [{ texto: "Vai copiar " }, ...nomesDasColunas(titulos), { texto: resto() }];
}

export type Faltas = { bases: Lado[]; chave: boolean; colunas: boolean };

/** "Falta escolher as bases, a chave e as colunas." Nulo se nada falta. */
export function oQueFalta({ bases, chave, colunas }: Faltas): string | null {
    const itens = [
        bases.length === 2 ? "as bases" : bases.length === 1 && `a ${BASE_DO_LADO[bases[0]]}`,
        chave && "a chave",
        colunas && "as colunas",
    ].filter((item): item is string => !!item);
    return itens.length > 0 ? `Falta escolher ${emLista(itens)}.` : null;
}

/** "ABS Valor não aparece: ..." */
export function porQueNaoAparecem(titulos: string[], destino: Lado): string {
    const uma = titulos.length === 1;
    return `${emLista(titulos)} não ${uma ? "aparece" : "aparecem"}: ao gravar, o app ${uma ? "a calcula" : "as calcula"} de novo na ${NOME_DO_LADO[destino]}, a partir da coluna de valor.`;
}

export const seraoRefeitas = (titulos: string[], destino: Lado) =>
    `Você vai copiar a coluna de valor da ${NOME_DO_LADO[destino]}: ${emLista(titulos)} ${titulos.length === 1 ? "será refeita" : "serão refeitas"} com os valores copiados.`;

export const sairam = (titulos: string[]) =>
    titulos.length === 1
        ? `Esta base não tem a coluna ${titulos[0]}, que saiu da cópia.`
        : `Esta base não tem as colunas ${emLista(titulos)}, que saíram da cópia.`;

/** As sem título que a base de agora também tem, mas podem ser outras. */
export const podemSerOutras = (titulos: string[]) =>
    titulos.length === 1
        ? `${titulos[0]} saiu da cópia: a base mudou, e sem título não dá para saber se é a mesma. Confira e marque de novo.`
        : `Saíram da cópia: ${emLista(titulos)}. A base mudou, e sem título não dá para saber se são as mesmas. Confira e marque de novo.`;

/** O app recusou porque a base mudou desde que a tela a leu. */
export const naoTemMais = (titulos: string[], lado: Lado) =>
    `A ${BASE_DO_LADO[lado]} não tem mais ${titulos.length === 1 ? "a coluna" : "as colunas"} ${emLista(titulos)}. Confira e copie de novo.`;
