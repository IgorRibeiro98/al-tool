import { expect, it } from "vitest";
import { colunasNaTela } from "./planilha";

/** Se a coluna fica à direita, conforme o que há nela e o número que o servidor leu de cada célula. */
const aDireita = (celulas: Array<string | null>, numeros: Array<number | null>, dinheiro = false) => {
    const algum = numeros.some((n) => n != null);
    const colunas = [{ col_index: 1, excel_name: "X", sqlite_name: "x" }];
    const previa = { versao: 1, coluna_valor: null, linhas: celulas.length, colunas, columns: ["x"], rows: celulas.map((x) => ({ x })), numeros: algum ? { x: numeros } : {} };
    return colunasNaTela(previa, () => dinheiro)[0].aDireita;
};

it.each([
    ["números com casas decimais", ["1.5", "20"], [1.5, 20], true],
    ["quase todos números", ["1.5", "abc", "20", null], [1.5, null, 20, null], true],
    ["número de nota, que é código", ["21000", "21001"], [21000, 21001], false],
    ["texto com um número perdido", ["a", "b", "1.5"], [null, null, 1.5], false],
    ["texto", ["a", "b"], [null, null], false],
    ["vazia", [null, null], [null, null], false],
] as Array<[string, Array<string | null>, Array<number | null>, boolean]>)("%s", (_, celulas, numeros, esperado) => {
    expect(aDireita(celulas, numeros)).toBe(esperado);
});

it("marcada como dinheiro, vai para a direita se tem número; de texto, continua onde estava", () => {
    expect(aDireita(["21000", "x"], [21000, null], true)).toBe(true);
    expect(aDireita(["a", "b"], [null, null], true)).toBe(false);
});
