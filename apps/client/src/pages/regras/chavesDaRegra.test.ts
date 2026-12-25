import { describe, expect, it } from "vitest";
import type { KeyRow } from "@/types/configs";
import { paraEnvio } from "./chavesDaRegra";
import { lerReais, mostrarReais } from "./diferencaAceita";

const linha = (id: string, campos: Partial<KeyRow>): KeyRow => ({
    id,
    key_identifier: "",
    mode: "pair",
    keys_pair_id: null,
    contabil_key_id: null,
    fiscal_key_id: null,
    ...campos,
});

describe("paraEnvio", () => {
    const notaEValor = linha("0", { key_identifier: "CHAVE_2", keys_pair_id: 50, ordem: 4 });
    const nota = linha("1", { key_identifier: "CHAVE_3", keys_pair_id: 51, ordem: 7 });

    it("refaz os identificadores e a ordem pelo lugar na tela", () => {
        expect(paraEnvio([notaEValor, nota])).toEqual([
            { key_identifier: "CHAVE_1", keys_pair_id: 50, ordem: 1 },
            { key_identifier: "CHAVE_2", keys_pair_id: 51, ordem: 2 },
        ]);
    });

    it("depois de reordenar, a primeira da tela é a CHAVE_1", () => {
        expect(paraEnvio([nota, notaEValor])).toEqual([
            { key_identifier: "CHAVE_1", keys_pair_id: 51, ordem: 1 },
            { key_identifier: "CHAVE_2", keys_pair_id: 50, ordem: 2 },
        ]);
    });

    it("a linha de chaves separadas sai com as duas, como entrou", () => {
        const separada = linha("2", { mode: "separate", contabil_key_id: 7, fiscal_key_id: 8 });
        expect(paraEnvio([nota, separada])[1]).toEqual({ key_identifier: "CHAVE_2", contabil_key_id: 7, fiscal_key_id: 8, ordem: 2 });
    });
});

describe("diferença aceita", () => {
    it.each([
        ["1,00", 1],
        ["1", 1],
        ["0,5", 0.5],
        [",5", 0.5],
        ["2,", 2],
        ["2.50", 2.5], // colado de outro lugar: ponto e uma ou duas casas
        ["2.5", 2.5],
        ["1.234", 1234], // três casas depois do ponto é milhar, como se escreve aqui
        ["1.234,56", 1234.56],
        ["1.234.567,8", 1234567.8],
        ["1,234.56", 1234.56], // com os dois, o último separa os centavos
        ["R$ 1.234,56", 1234.56],
        ["r$ 5,00", 5],
        [" 1 234,56 ", 1234.56],
        ["0", 0],
        ["", 0], // vazio vale zero, como no backend
    ])("%j vale %d", (texto, valor) => expect(lerReais(texto)).toEqual({ valor }));

    it.each(["-1", "\u22121,00", "- 0,5", "R$ -3"])("%j é negativo", (texto) =>
        expect(lerReais(texto)).toEqual({ erro: "A diferença aceita não pode ser negativa." }),
    );
    it.each(["1,234", "0,005", "0.500", "2.5000"])("%j tem casas demais", (texto) =>
        expect(lerReais(texto)).toEqual({ erro: "Use até duas casas depois da vírgula." }),
    );
    it.each(["abc", "1,2,3", "12.34.56", "1e3", "1,00 real", ",", "R$", " r$ ", "R$R$ 5", "99999999999999999999"])("%j não é um valor", (texto) =>
        expect(lerReais(texto)).toEqual({ erro: "Digite um valor em reais, como 1,00." }),
    );

    it.each([
        [1, "1,00"],
        [2.5, "2,50"],
        [1234.5, "1.234,50"],
        [0, "0,00"],
        [0.005, "0,005"], // gravado por outra versão: não se arredonda sem a pessoa pedir
    ])("%d aparece como %j", (valor, texto) => expect(mostrarReais(valor)).toBe(texto));
});
