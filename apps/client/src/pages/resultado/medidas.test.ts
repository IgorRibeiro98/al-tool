import { expect, it } from "vitest";
import type { Coluna, Nota, PaginaDeNotas } from "@/services/notasService";
import { colunasNaTela, largurasDasColunas } from "./medidas";

const coluna = (nome: string, monetaria = false): Coluna => ({ nome, titulo: nome, monetaria, padrao: false });
const TODAS = [coluna("nota"), coluna("fornecedor"), coluna("valor", true), coluna("abs", true), coluna("inverter", true)];
const LONGO = "Indústria e Comércio de Embalagens Plásticas Três Corações do Sul Ltda.";

/** Uma página com uma nota, em que toda coluna de valor tem `numero`. */
function pagina(numero: number, campos: Partial<Nota> = {}): PaginaDeNotas {
    const valores = { nota: "20035", fornecedor: LONGO, valor: numero, abs: numero, inverter: -numero };
    return {
        total: 1,
        colunas: { a: TODAS, b: TODAS },
        somas: { a: numero, b: numero, diferenca: 0 },
        data: [{ valorA: numero, valorB: numero, diferenca: 0, linhasA: 1, linhasB: 1, a: valores, b: valores, ...campos }],
    } as unknown as PaginaDeNotas;
}
const naTela = (p: PaginaDeNotas, colunasA: string[], largura: number) =>
    colunasNaTela(p, { page: 1, situacao: "dif", colunasA, colunasB: [] }, largura).a.map((c) => c.nome);

it("coluna de valor que não cabe inteira sai da tabela, a última escolhida primeiro", () => {
    const milhoes = pagina(35_557_630);
    expect(naTela(milhoes, ["valor", "abs", "inverter"], 1440)).toEqual(["valor", "abs", "inverter"]);
    expect(naTela(milhoes, ["valor", "abs", "inverter"], 1024)).toEqual(["valor", "abs"]);
    expect(naTela(milhoes, ["inverter", "abs", "valor"], 1024)).toEqual(["abs", "inverter"]);
    expect(naTela(milhoes, ["valor", "abs", "inverter"], 900)).toEqual(["valor", "abs"]);
    expect(naTela(pagina(355_576_300), ["valor", "abs"], 900)).toEqual(["valor"]);
});

it("o texto encolhe antes de sair", () => {
    expect(naTela(pagina(98_765_432_109.87), ["nota", "fornecedor"], 900)).toEqual(["nota", "fornecedor"]);
    expect(naTela(pagina(35_557_630), ["valor", "abs", "fornecedor"], 1024)).toEqual(["valor", "abs"]);
});

it("em rodada que não comparou, a base usa a largura toda", () => {
    const pedido = { page: 1, lado: "a", colunasA: ["valor", "abs", "inverter", "nota"], colunasB: [] } as const;
    const { a, b } = colunasNaTela(pagina(35_557_630), { ...pedido, colunasA: [...pedido.colunasA], colunasB: [] }, 1024);
    expect(a.map((c) => c.nome)).toEqual(["nota", "valor", "abs", "inverter"]);
    expect(b).toEqual([]);
});

it("a coluna de valor tem largura fixa, com lugar para dizer que a nota tem mais linhas", () => {
    const linhas = [{ valores: { valor: 35_557_630 }, mais: 0 }];
    expect(largurasDasColunas([TODAS[0], TODAS[2]], linhas, ["9rem"])[1]).toBe("calc(13ch + 1rem)");
    expect(largurasDasColunas([TODAS[2], TODAS[0]], [{ ...linhas[0], mais: 11 }], ["9rem"])[0]).toBe("calc(17ch + 1rem)");
});

it("sem coluna de texto, a primeira de valor estica, e a tabela não fica com um vão na ponta", () => {
    const linhas = [{ valores: { valor: 35_557_630, abs: 1 }, mais: 0 }];
    expect(largurasDasColunas([TODAS[2], TODAS[3]], linhas, ["9rem"])).toEqual(["minmax(calc(13ch + 1rem),1fr)", "calc(8ch + 1rem)"]);
});
