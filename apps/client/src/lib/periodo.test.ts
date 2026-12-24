import { describe, expect, it } from "vitest";
import { cadaPeriodo, chaveDoPeriodo, citaOutroPeriodo, nomeSugerido, periodoDoNome, podeVirarPeriodo, rotuloPeriodo, rotuloPeriodos } from "./periodo";

it("rotuloPeriodo", () => {
    expect(rotuloPeriodo("2025-12")).toBe("12/2025");
});

describe("chaveDoPeriodo", () => {
    // Os mesmos casos de backend/tests/test_periodo.py: a tela não pode dizer outra coisa.
    it.each([
        ["12/2025", "2025-12"], ["1/2025", "2025-01"], [" 12-2025 ", "2025-12"], ["2025-12", "2025-12"], ["2025/1", "2025-01"],
        ["13/2025", null], ["dez/25", null], ["1º tri 2025", null], ["", null],
        ["12/25", null], ["00/2025", null], ["12/2025 a", null], ["12/1899", null], ["2025-12-01", null], ["122025", null],
    ])("%j", (texto, chave) => expect(chaveDoPeriodo(texto)).toBe(chave));

    it.each(["", "0", "1", "12", "12/", "1-2", "12/20", "12/202", "2", "20", "2025", "2025-", "2025-1", "12/199"])("%j ainda pode virar mês e ano", (texto) =>
        expect(podeVirarPeriodo(texto)).toBe(true),
    );
    it.each(["13", "00", "12/25", "dez", "2025-13", "12/2025 a", "12 "])("%j não vira mais", (texto) => expect(podeVirarPeriodo(texto)).toBe(false));
});

describe("rotuloPeriodos", () => {
    it.each<[string[], string]>([
        [[], ""],
        [["2025-12"], "12/2025"],
        [["2025-11", "2025-10", "2025-11"], "10 e 11/2025"],
        [["2025-12", "2025-10", "2025-11"], "10, 11 e 12/2025"],
        [["2026-01", "2025-12"], "12/2025 e 01/2026"],
        [["2025-11", "2025-12", "2026-01"], "11/2025, 12/2025 e 01/2026"],
        [["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07", "2025-08"], "01/2025 a 08/2025"],
        [["2025-10", "2025-11", "2025-12", "2026-01", "2026-02"], "10/2025 a 02/2026"],
        [["2025-08", "2025-01", "2025-02", "2025-03", "2025-04", "2025-05"], "6 períodos, de 01/2025 a 08/2025"],
    ])("%j", (chaves, texto) => expect(rotuloPeriodos(chaves)).toBe(texto));
});

describe("cadaPeriodo", () => {
    const ano = (a: number, ...meses: number[]) => meses.map((m) => `${a}-${String(m).padStart(2, "0")}`);
    const TODOS = ano(2025, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12);
    it.each<[string, string[], string[]]>([
        ["nenhum", [], []],
        ["anos diferentes", ano(2025, 12).concat(ano(2024, 1)), ["01/2024", "12/2025"]],
        ["cada ano com os seus meses", [...ano(2024, 10, 11), ...ano(2025, 3)], ["10 e 11/2024", "03/2025"]],
        ["mais de 4 espalhados", ano(2025, 11, 1, 3, 5, 8), ["01, 03, 05, 08 e 11/2025"]],
        ["um ano sem buraco", TODOS, ["01/2025 a 12/2025"]],
        ["sem buraco na virada do ano", [...ano(2025, 10, 11, 12), ...ano(2026, 1, 2)], ["10/2025 a 02/2026"]],
        ["um buraco só", TODOS.filter((c) => c !== "2025-06"), ["01, 02, 03, 04, 05, 07, 08, 09, 10, 11 e 12/2025"]],
        ["repetido", [...ano(2025, 11), ...ano(2024, 1, 1)], ["01/2024 (2 bases)", "11/2025"]],
        ["repetido no meio do ano", ano(2025, 1, 2, 3, 3, 3, 4), ["01 e 02/2025", "03/2025 (3 bases)", "04/2025"]],
        ["o intervalo esconderia o repetido", ano(2025, 1, 2, 3, 4, 5, 5), ["01, 02, 03 e 04/2025", "05/2025 (2 bases)"]],
    ])("%s", (_, chaves, trechos) => expect(cadaPeriodo(chaves)).toEqual(trechos));
});

it.each([
    ["razao_122025.xlsx", "12/2025"], ["livro 2025-12.csv", "12/2025"], ["razao 12-2025 final.xlsx", "12/2025"],
    ["razao_202512.txt", "12/2025"], ["razao_20122025.xlsx", ""], ["razao_132025.xlsx", ""],
    ["102025_112025.xlsx", ""], ["razao.xlsx", ""],
    ["livro 12.2025.xlsx", "12/2025"], ["livro_2025_12.xlsx", "12/2025"], ["livro 12 2025.xlsx", "12/2025"],
    ["razao 12-2025 (122025).xlsx", "12/2025"], ["livro_189912.csv", ""], ["livro_210001.csv", ""],
    ["nota 1122025.csv", ""], ["parte_1_2025.csv", ""], ["razao 223 12-2025.xlsx", "12/2025"],
    // data completa não é período: costuma ser o dia da exportação
    ["razao 20-12-2025.xlsx", ""], ["razao_20-12-2025", ""], ["razao_05-12-2025", ""], ["razao_2025-12-01", ""],
    ["10_11_2025", ""], ["razao 12.12.2025.xlsx", ""], ["razao 2025-12-20.xlsx", ""], ["razao 12-20-2025.xlsx", ""],
    ["Razão 31/12/2025", ""],
    // e não anula outro período do nome
    ["razao_12-2025_05-01-2026", "12/2025"], ["razao_122025_20260105", "12/2025"],
    // número solto ou ligado por outra coisa não faz data
    ["empresa 2 12-2025", "12/2025"], ["razao 2025-12 (1).xlsx", "12/2025"], ["razao_202512 (2).xlsx", "12/2025"],
    ["razao_202012", "12/2020"], ["razao_201907", "07/2019"],
    // intervalo de meses não é o último deles
    ["razao 10 e 11-2025.xlsx", ""], ["razao 01 a 12 2025.xlsx", ""], ["01 a 12-2025", ""], ["razao 10, 11-2025.xlsx", ""],
    ["razao 2025-01 a 12.xlsx", ""], ["razao 01 até 122025.xlsx", ""],
    // hífen, barra e "&" também ligam um intervalo
    ["razao 10-11/2025", ""],
    ["razao 10 - 11-2025", ""],
    ["Razão 10 – 11 2025", ""],
    ["razao 10 — 11-2025", ""],
    ["razao 10/11-2025", ""],
    ["razao 10 & 11-2025", ""],
    ["razao 10-11-12 2025", ""],
    ["razao 01-03_2025", ""],
    ["razao 01 - 12 2025", ""],
    ["razao 2025-10/11", ""],
    ["razao 2025-10 - 11", ""],
    ["razao 2025-10_11", ""],
    ["razao 9-10/2025", ""],
    ["razao de 10-11/2025", ""],
    ["razao 10 ao 12-2025", ""],
    ["razao 1-2025 a 12-2025", ""],
    ["razao 1/2025 a 12-2025", ""],
    ["razao 1-2025", ""],
    ["empresa 05 - 12-2025", ""],
    ["razao 10-2025 a 12-2025", ""],
    ["razao 10 a 12 de 2025", ""],
    ["extrato_20251231235959", ""],
    ["conta 2.1.01.2025", ""],
    ["razao_10_-_11-2025", ""],
    ["razao 10_a_12-2025", ""],
    ["razao 10 ate 12-2025", ""],
    ["razao 10 à 12-2025", ""],
    ["razao 1.2025 a 12-2025", ""],
    ["razao 1_2025 - 12_2025", ""],
    ["razao 2025-1 a 2025-12", ""],
    ["razao 12-2025 a 1.2026", ""],
    // e o que não é intervalo continua sugerido
    ["razao 2025-12 (1).xlsx", "12/2025"],
    ["razao_202512 (2).xlsx", "12/2025"],
    ["razao_12-2025_05-01-2026", "12/2025"],
    ["razao_122025_20260105", "12/2025"],
    ["05_razao_12_2025", "12/2025"],
    ["emp_12_122025", "12/2025"],
    ["Livro de Entradas 12-2025 (1)", "12/2025"],
    ["balancete_2025_12_v3", "12/2025"],
    ["razao_12_2025_2", "12/2025"],
    ["Razão 223 e 224 12-2025", "12/2025"],
    ["parte 1 de 2 - 12-2025", "12/2025"],
    ["CNPJ 12.345.678-0001-90 12-2025", "12/2025"],
    ["Razão 12-2025 05.01.2026", "12/2025"],
    ["Razão Analítico_11-2025_v2", "11/2025"],
    ["filial 3 - 2025-11 - v2", "11/2025"],
    ["serie_2_2025-11", "11/2025"],
    ["razao 12-2025 - 2", "12/2025"],
    ["conta 3.2025 12-2025", "12/2025"],
])("período de %s", (nome, p) => expect(periodoDoNome(nome)).toBe(p));

it.each<[string, string, boolean]>([
    ["razao 1-2025.xlsx", "12/2025", true],
    ["razao 1-2025.xlsx", "01/2025", false],
    ["razao_122025_012026.xlsx", "12/2025", true],
    ["razao 2025-1.xlsx", "2025-12", true],
    ["razao.xlsx", "12/2025", false],
    ["razao 2025.xlsx", "12/2025", false],
    // o mês ligado a outro também é citado, com o ano dele
    ["razao 10 e 11-2025.xlsx", "11/2025", true],
    ["razao 9-10/2025", "10/2025", true],
    ["razao 2025-10_11", "10/2025", true],
    ["razao 11-11/2025", "11/2025", false],
    // data completa é o dia de alguma coisa, e não um período
    ["razao 20-11-2025.xlsx", "12/2025", false],
    ["razao_2025-11-01", "12/2025", false],
    ["razao_12-2025_05-01-2026", "12/2025", false],
])("%s cita um período que não é %s: %s", (nome, periodo, cita) => expect(citaOutroPeriodo(nome, periodo)).toBe(cita));

describe("nomeSugerido", () => {
    const base = (nome: string, periodoChave: string | null = null) => ({ nome, periodoChave });

    it("junta os nomes distintos, na ordem, e os períodos", () => {
        expect(nomeSugerido([base("Razão 223 Fornecedores", "2025-11"), base("Razão 223 Fornecedores", "2025-10")]))
            .toBe("Razão 223 Fornecedores 10 e 11/2025");
        expect(nomeSugerido([base("Razão", "2025-12"), base("Livro", "2025-12")])).toBe("Razão + Livro 12/2025");
    });

    it("não repete o período que o nome já traz", () => {
        for (const escrito of ["12/2025", "12-2025", "2025-12", "122025", "202512", "12.2025", "12 2025", "(12/2025)", "- 12/2025"]) {
            expect(nomeSugerido([base(`Razão ${escrito}`, "2025-12")])).toBe("Razão 12/2025");
        }
        expect(nomeSugerido([base("Razão 10/2025", "2025-10"), base("Razão 11/2025", "2025-11")])).toBe("Razão 10 e 11/2025");
        expect(nomeSugerido([base("12/2025", "2025-12")])).toBe("12/2025");
    });

    it.each([
        ["razao_20-12-2025", "razao_20-12-2025 12/2025"],
        ["Razão 01.12.2025", "Razão 01.12.2025 12/2025"],
        ["Razão 31/12/2025", "Razão 31/12/2025 12/2025"],
        ["razao_2025-12-01", "razao_2025-12-01 12/2025"],
        ["empresa 2 12-2025", "empresa 2 12/2025"],
    ])("data completa no fim fica inteira: %s", (nome, sugerido) => {
        expect(nomeSugerido([base(nome, "2025-12")])).toBe(sugerido);
    });

    it("reconhece AAAAMM de 2019 e 2020 no fim do nome", () => {
        expect(nomeSugerido([base("razao_202012", "2020-12")])).toBe("razao 12/2020");
        expect(nomeSugerido([base("razao_201907", "2019-07")])).toBe("razao 07/2019");
        expect(nomeSugerido([base("razao 1/2025", "2025-01")])).toBe("razao 01/2025");
    });

    it("só tira os parênteses que guardam apenas o período", () => {
        expect(nomeSugerido([base("Razão (v 12-2025)", "2025-12")])).toBe("Razão (v 12-2025) 12/2025");
        expect(nomeSugerido([base("Razão ( 12-2025 )", "2025-12")])).toBe("Razão 12/2025");
    });

    it.each([
        ["Razão 10-11/2025", "2025-11", "Razão 10-11/2025 11/2025"],
        ["Razão 10 – 11/2025", "2025-11", "Razão 10 – 11/2025 11/2025"],
        ["razao_10_-_11-2025", "2025-11", "razao_10_-_11-2025 11/2025"],
        ["Razão 10/2025-12/2025", "2025-12", "Razão 10/2025-12/2025 12/2025"],
        // com palavra, o intervalo já se lê certo
        ["Razão 10 a 12-2025", "2025-12", "Razão 10 a 12/2025"],
        // e o traço que não liga dois meses continua saindo
        ["Filial 3 - 12/2025", "2025-12", "Filial 3 12/2025"],
        ["Razão 223 - 12/2025", "2025-12", "Razão 223 12/2025"],
        ["Parte 1 de 2 - 12/2025", "2025-12", "Parte 1 de 2 12/2025"],
        ["Razão 12-12/2025", "2025-12", "Razão 12 12/2025"],
    ])("o traço de um intervalo de meses não some: %s", (nome, chave, sugerido) => {
        expect(nomeSugerido([base(nome, chave)])).toBe(sugerido);
    });

    it("mantém o que é de outro período", () => {
        expect(nomeSugerido([base("Saldo de 11/2025", "2025-12")])).toBe("Saldo de 11/2025 12/2025");
    });

    it("corta o nome em até 80, na palavra, e nunca o período", () => {
        const longo = nomeSugerido([base("Fornecedores ".repeat(10), "2025-12")]);
        expect(longo).toBe(`${"Fornecedores ".repeat(5)}12/2025`);
        expect(longo.length).toBeLessThanOrEqual(80);
        expect(nomeSugerido([base("x".repeat(100), "2025-12")])).toBe(`${"x".repeat(72)} 12/2025`);
        expect(nomeSugerido([base("x".repeat(100))])).toBe("x".repeat(80));
    });

    it("sem período, só o nome; sem base, nada", () => {
        expect(nomeSugerido([base("Razão"), base("Livro", "2025-12")])).toBe("Razão + Livro 12/2025");
        expect(nomeSugerido([base("Razão")])).toBe("Razão");
        expect(nomeSugerido([])).toBe("");
    });
});
