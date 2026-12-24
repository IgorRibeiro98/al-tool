import { expect, it } from "vitest";
import { basesJuntas, motivoDoLado, oQueVaiAcontecer, problemasDe } from "./textosDaNova";

const TODAS: EtapaConciliacao[] = ["conciliacao", "estorno", "cancelamento"];
const pronta = { a: [1], b: [4], conciliacao: 10, estorno: 20, cancelamento: 30 };
const frase = (etapas: EtapaConciliacao[], linhas: { a: number | null; b: number | null }, campos = {}, temRegra = true) => {
    const escolha = { ...pronta, etapas, ...campos };
    return oQueVaiAcontecer(etapas, linhas, problemasDe(escolha, escolha, temRegra));
};

it.each([
    [TODAS, { a: 1899, b: 1864 }, "Vai cruzar 1.899 linhas contábeis com 1.864 fiscais."],
    [TODAS, { a: 1, b: 1 }, "Vai cruzar 1 linha contábil com 1 fiscal."],
    [TODAS, { a: 1899, b: null }, "Vai cruzar as linhas contábeis com as fiscais."],
    [["estorno"], { a: 1034, b: 7 }, "Vai marcar estornos em 1.034 linhas contábeis."],
    [["estorno"], { a: null, b: 7 }, "Vai marcar estornos nas linhas contábeis."],
    [["cancelamento"], { a: null, b: 1024 }, "Vai separar notas canceladas em 1.024 linhas fiscais."],
    [["estorno", "cancelamento"], { a: 1034, b: 1 }, "Vai marcar estornos em 1.034 linhas contábeis e separar notas canceladas em 1 linha fiscal."],
    [["estorno", "cancelamento"], { a: 1034, b: null }, "Vai marcar estornos nas linhas contábeis e separar notas canceladas nas linhas fiscais."],
] as const)("%j sobre %j", (etapas, linhas, esperada) => {
    expect(frase([...etapas], linhas)).toBe(esperada);
});

it.each([
    [{ b: [] }, "Falta marcar a base fiscal."],
    [{ a: [] }, "Falta marcar a base contábil."],
    [{ a: [], b: [] }, "Falta marcar a base contábil e a fiscal."],
    [{ estorno: undefined }, "Falta escolher a regra de estorno."],
    [{ b: [], estorno: undefined, conciliacao: undefined }, "Falta marcar a base fiscal. Falta escolher a regra de conciliação e a de estorno."],
])("diz o que falta: %j", (campos, esperada) => {
    expect(frase(TODAS, { a: 1, b: 1 }, campos)).toBe(esperada);
});

it("sem etapa nenhuma, falta marcar o que fazer; sem regra nenhuma, falta criar uma", () => {
    expect(frase([], { a: 1, b: 1 })).toBe("Falta marcar o que fazer.");
    expect(frase([], { a: 1, b: 1 }, {}, false)).toBe("Falta criar uma regra.");
});

it("o lado que ninguém usa não é problema, e diz por que está apagado", () => {
    expect(problemasDe({ ...pronta, etapas: ["estorno"] }, { a: [1], b: [] }, true)).toEqual({});
    expect(motivoDoLado(["estorno"], "b")).toBe("Só marcar estornos não usa a base fiscal.");
    expect(motivoDoLado(["cancelamento"], "a")).toBe("Só separar notas canceladas não usa a base contábil.");
    for (const lado of ["a", "b"] as const) {
        expect(motivoDoLado(TODAS, lado)).toBeNull();
        expect(motivoDoLado(["estorno", "cancelamento"], lado)).toBeNull();
        expect(motivoDoLado([], lado)).toBeNull();
    }
});

const base = (id: number, nome: string, periodo: string | null): Base => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return { id, tipo: "CONTABIL", nome, periodo, periodoChave: ano ? `${ano}-${mes}` : null };
};
it.each([
    ["períodos diferentes", [base(1, "Razão", "12/2025"), base(2, "Razão", "01/2024")], "2 bases marcadas entram juntas, como uma só: 01/2024 e 12/2025."],
    ["do mesmo ano", [base(1, "Razão", "10/2025"), base(2, "Razão", "11/2025")], "2 bases marcadas entram juntas, como uma só: 10 e 11/2025."],
    ["período repetido", [base(1, "Razão 223", "11/2025"), base(2, "Razão 224", "11/2025")], "2 bases marcadas entram juntas, como uma só: Razão 223 e Razão 224."],
    [
        "período que não é mês e ano",
        [base(1, "Razão", "10/2025"), base(2, "Safra", "safra 24"), base(3, "Impostos", null)],
        "3 bases marcadas entram juntas, como uma só: Razão, Safra e Impostos.",
    ],
])("diz quais entram juntas: %s", (_, bases, frase) => {
    expect(basesJuntas(bases)).toBe(frase);
});
