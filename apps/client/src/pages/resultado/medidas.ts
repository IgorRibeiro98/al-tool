import type { Lado } from "@/lib/bases";
import { colunasVisiveis } from "@/lib/colunasVisiveis";
import { diferenca, valor } from "@/lib/formato";
import type { Coluna, FiltroNotas, Nota, PaginaDeNotas } from "@/services/notasService";

/** Uma célula como aparece na tela. */
export function textoDe(coluna: Coluna, v: unknown): string {
    if (v == null) return "";
    return typeof v === "number" && (coluna.monetaria || !Number.isInteger(v)) ? valor(v) : String(v);
}

/** Um lado de uma nota: a primeira linha dela, e quantas outras há. */
export type LinhaDoLado = { valores: Record<string, unknown> | null; mais: number };

export const linhasDoLado = (notas: Nota[], lado: Lado): LinhaDoLado[] =>
    notas.map((n) => ({ valores: n[lado], mais: (lado === "a" ? n.linhasA : n.linhasB) - 1 }));

/** Quantas colunas o texto de um lado ocupa. Sem nenhuma marcada, uma fica, para dizer que o valor é uma soma. */
export const vaoDoTexto = (colunas: Coluna[]) => Math.max(1, colunas.length);

/** A diferença só se soma onde houve comparação e ela não bateu. */
export const somaDaDiferenca = ({ somas, total }: PaginaDeNotas, { situacao }: FiltroNotas) =>
    situacao === "dif" && total > 0 ? diferenca(somas.diferenca) : "";

/** Letras que os números de uma coluna pedem. O `ch` é a largura do zero, então ponto e vírgula deixam folga. */
const letrasDosNumeros = (textos: string[]) => Math.max(12, ...textos.map((t) => t.length));

/** No T os dois valores têm a mesma largura, para a espinha ficar no meio. */
export const letrasDoValor = ({ data, somas }: PaginaDeNotas, lado?: Lado) =>
    letrasDosNumeros([
        ...(lado === "b" ? [] : [valor(somas.a), ...data.map((n) => valor(n.valorA))]),
        ...(lado === "a" ? [] : [valor(somas.b), ...data.map((n) => valor(n.valorB))]),
    ]);

export const letrasDaEspinha = (pagina: PaginaDeNotas, pedido: FiltroNotas) =>
    letrasDosNumeros([
        somaDaDiferenca(pagina, pedido),
        ...pagina.data.map((n) => (n.diferenca === null ? "" : diferenca(n.diferenca))),
    ]);

/** As três partes do T. Os dois lados têm a mesma largura: a espinha fica no meio, e não muda de lugar com o conteúdo. */
export const partesDoT = (pagina: PaginaDeNotas, pedido: FiltroNotas) =>
    `minmax(0,1fr) max(${ESPINHA_MINIMA}px,${larguraDeNumero(letrasDaEspinha(pagina, pedido))}) minmax(0,1fr)`;

/** Separar canceladas não lê valor nenhum da fiscal. */
export const temValor = ({ data }: PaginaDeNotas, lado: Lado) => lado === "a" || data.some((n) => n.valorB !== null);

/** Com o espaço dos dois lados da célula. */
export const larguraDeNumero = (letras: number) => `calc(${letras}ch + 1rem)`;

/** Texto mais estreito que `legiveis` não diz nada, e a coluna sai da tabela. */
const LETRAS = { min: 6, legiveis: 9, max: 24, tituloDeNumero: 8 };

/** Letras que cada coluna pede, na ordem da tabela. A primeira também diz quantas linhas a nota tem a mais. */
const letrasDasColunas = (colunas: Coluna[], linhas: LinhaDoLado[]) =>
    colunas.map((c, i) => {
        const maior = Math.max(
            0,
            ...linhas.map(({ valores, mais }) => textoDe(c, valores?.[c.nome]).length + (i === 0 && mais > 0 ? ` +${mais}`.length : 0)),
        );
        // O título de um número quebra em linhas; o de um texto conta para a largura.
        return c.monetaria ? Math.max(LETRAS.tituloDeNumero, maior) : Math.max(LETRAS.min, c.titulo.length, maior);
    });

/**
 * As larguras de uma tabela em que o número nunca é cortado: a coluna de texto é que cede.
 * `fixas` são as colunas que têm largura própria. Cada texto ganha o que pede, até a parte igual do que sobra, e
 * o resto se divide pelo tamanho do texto. Toda linha é uma grade separada, com as mesmas medidas: por isso as
 * medidas saem dos dados, e não do conteúdo de cada uma. A fonte da linha dá o `ch`; ela não pode mudar.
 */
export function largurasDasColunas(colunas: Coluna[], linhas: LinhaDoLado[], fixas: string[]): string[] {
    if (colunas.length === 0) return ["minmax(0,1fr)"];
    const letras = letrasDasColunas(colunas, linhas);
    const numeros = letras.filter((_, i) => colunas[i].monetaria).map(larguraDeNumero);
    const textos = colunas.length - numeros.length;
    const livre = `(100% - ${[...fixas, ...numeros].join(" - ")})`;
    return colunas.map((c, i) => {
        const doNumero = larguraDeNumero(letras[i]);
        if (c.monetaria) return textos === 0 && i === 0 ? `minmax(${doNumero},1fr)` : doNumero; // alguém ocupa a sobra
        const pedidas = Math.min(LETRAS.max, letras[i]);
        return `minmax(min(${pedidas}ch + 1rem, ${livre} / ${textos}),${pedidas}fr)`;
    });
}

export const ESPINHA_MINIMA = 124;
export const LARGURA_DA_MARCA = 168;
/** O `mx-5` dos dois lados, e uma folga para a barra de rolagem, que muda de largura com o sistema. */
const MARGENS = 40 + 8;
/** As larguras do CSS em pixels: o `ch` da Archivo em 14px é 8. */
const emPixels = (letras: number) => letras * 8 + 16;

/**
 * As colunas pedidas que cabem inteiras numa janela de `largura`, na ordem da tabela. O texto cede primeiro, até
 * ficar ilegível. Daí em diante saem colunas, da última escolhida para a primeira.
 */
export function colunasNaTela(pagina: PaginaDeNotas, pedido: FiltroNotas, largura: number): Record<Lado, Coluna[]> {
    const { lado } = pedido;
    const doValor = emPixels(letrasDoValor(pagina, lado));
    const sobra = lado
        ? largura - MARGENS - LARGURA_DA_MARCA - (temValor(pagina, lado) ? doValor : 0)
        : (largura - MARGENS - Math.max(ESPINHA_MINIMA, emPixels(letrasDaEspinha(pagina, pedido)))) / 2 - doValor;

    const queCabem = (l: Lado, pedidas: string[] = []) => {
        const linhas = linhasDoLado(pagina.data, l);
        for (let quantas = pedidas.length; quantas > 0; quantas--) {
            const colunas = colunasVisiveis(pagina.colunas[l], pedidas, quantas);
            const letras = letrasDasColunas(colunas, linhas);
            const minima = colunas.map((c, i) => emPixels(c.monetaria ? letras[i] : Math.min(LETRAS.legiveis, letras[i])));
            if (minima.reduce((soma, px) => soma + px, 0) <= sobra) return colunas;
        }
        return [];
    };
    return { a: queCabem("a", pedido.colunasA), b: queCabem("b", pedido.colunasB) };
}
