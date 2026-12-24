import { valor } from "@/lib/formato";
import type { Coluna } from "@/services/notasService";

/** Uma célula como aparece na tela. */
export function textoDe(coluna: Coluna, v: unknown): string {
    if (v == null) return "";
    return typeof v === "number" && (coluna.monetaria || !Number.isInteger(v)) ? valor(v) : String(v);
}

/** As colunas que um pedido trouxe, na ordem dele. */
export const colunasPedidas = (colunas: Coluna[], pedidas: string[] = []) =>
    pedidas.flatMap((nome) => colunas.find((c) => c.nome === nome) ?? []);

/** Letras que os números de uma coluna pedem. O `ch` é a largura do zero, então ponto e vírgula deixam folga. */
export const letrasDosNumeros = (textos: string[]) => Math.max(12, ...textos.map((t) => t.length));

const LETRAS = { min: 6, max: 24 };

/**
 * As larguras de uma tabela em que o número nunca é cortado: a coluna de texto é que cede.
 * `fixas` são as colunas que têm largura própria. Cada texto ganha o que pede, até a parte igual do que sobra, e
 * o resto se divide pelo tamanho do texto. Toda linha é uma grade separada, com as mesmas medidas: por isso as
 * medidas saem dos dados, e não do conteúdo de cada uma. A fonte da linha dá o `ch`; ela não pode mudar.
 */
export function largurasDasColunas(colunas: Coluna[], linhas: Array<Record<string, unknown> | null>, fixas: string[]): string[] {
    if (colunas.length === 0) return ["minmax(0,1fr)"];
    const medidas = colunas.map((c) => {
        const maior = Math.max(...linhas.map((l) => textoDe(c, l?.[c.nome]).length), 0);
        return { numero: c.monetaria, letras: Math.max(LETRAS.min, c.titulo.length, maior) };
    });
    const numeros = medidas.filter((m) => m.numero).map((m) => larguraDeNumero(m.letras));
    const textos = medidas.length - numeros.length;
    const livre = `(100% - ${[...fixas, ...numeros].join(" - ")})`;
    return medidas.map(({ numero, letras }) => {
        if (numero) return `minmax(0,${larguraDeNumero(letras)})`;
        const pedidas = Math.min(LETRAS.max, letras);
        return `minmax(min(${pedidas}ch + 1rem, ${livre} / ${textos}),${pedidas}fr)`;
    });
}

/** Com o espaço dos dois lados da célula. */
export const larguraDeNumero = (letras: number) => `calc(${letras}ch + 1rem)`;
