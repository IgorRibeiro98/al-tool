import { inteiro, valor } from "@/lib/formato";

/** Uma coluna pronta para a tela: `celulas` é o texto de cada linha. */
export type ColunaNaTela = {
    /** O nome dela no banco, que não se repete na base. */
    nome: string;
    titulo: string;
    coluna: BaseColumn;
    dinheiro: boolean;
    aDireita: boolean;
    podeCopiar: boolean;
    celulas: string[];
};

const DATA = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?)?$/;
/** Data do Excel chega como "2025-11-03" ou "2025-11-03 10:30:00". O resto fica como está no arquivo. */
const comoNoExcel = (texto: string) =>
    texto.replace(DATA, (_, ano, mes, dia, hora) => `${dia}/${mes}/${ano}${hora && hora !== "00:00:00" ? ` ${hora}` : ""}`);

export const ehDinheiro = (coluna: BaseColumn) => Number(coluna.is_monetary) === 1;

/** O texto de cada linha de uma coluna. `numeros`: o de cada uma, se há algum. */
export function celulasDe(brutas: string[], numeros: Array<number | null> | undefined, dinheiro: boolean) {
    const cheias = brutas.filter((texto) => texto.trim()).length;
    const lidas = numeros?.filter((n) => n != null) ?? [];
    const quaseSoNumeros = lidas.length * 2 >= cheias;
    return {
        quaseSoNumeros,
        // Só inteiros pode ser número de nota ou de documento, que se lê como texto.
        aDireita: !!numeros && (dinheiro || (quaseSoNumeros && lidas.some((n) => !Number.isInteger(n)))),
        celulas: brutas.map((texto, i) => {
            const numero = dinheiro ? numeros?.[i] : null;
            return numero != null ? valor(numero) : comoNoExcel(texto);
        }),
    };
}

/** As colunas da base, na ordem do arquivo. A tabela pode ter outras, de uma escolha anterior: essas não aparecem. */
export function colunasNaTela(previa: BasePreview, dinheiroEm: (coluna: BaseColumn) => boolean): ColunaNaTela[] {
    return previa.colunas
        .filter((c) => previa.columns.includes(c.sqlite_name))
        .sort((x, y) => x.col_index - y.col_index)
        .map((coluna) => {
            const nome = coluna.sqlite_name;
            const dinheiro = dinheiroEm(coluna);
            const { quaseSoNumeros, ...naTela } = celulasDe(previa.rows.map((linha) => linha[nome] ?? ""), previa.numeros[nome], dinheiro);
            return {
                nome,
                titulo: coluna.excel_name || nome,
                coluna,
                dinheiro,
                ...naTela,
                // Sem nada à vista não dá para saber, então oferece.
                podeCopiar: dinheiro || quaseSoNumeros,
            };
        });
}

/** O que está à vista. `total` nulo: a leitura não contou as linhas. */
export function quantasAVista(aVista: number, total: number | null | undefined): string {
    if (aVista === 0) return "Nenhuma linha";
    if (total == null ? aVista >= 50 : total > aVista) return `Primeiras ${aVista} linhas`;
    return aVista === 1 ? "1 linha" : `Todas as ${inteiro(aVista)} linhas`;
}

export const elementoDa = (raiz: ParentNode | null, seletor: "th" | "li", nome: string) =>
    [...(raiz?.querySelectorAll<HTMLElement>(`${seletor}[data-coluna]`) ?? [])].find((e) => e.dataset.coluna === nome);
