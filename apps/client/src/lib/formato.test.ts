import { afterEach, expect, it, vi } from "vitest";
import { data, dataEHora, diferenca, inteiro, valor } from "./formato";

afterEach(() => vi.unstubAllEnvs());

it.each([[1034, "1.034"], [0, "0"], [1234567, "1.234.567"]])("inteiro(%s)", (n, texto) => {
    expect(inteiro(n)).toBe(texto);
});

it.each([
    [1234.5, "1.234,50"],
    [0, "0,00"],
    [-3, "\u22123,00"], // o mesmo sinal de menos da diferença
    [-1e-10, "0,00"], // resto de soma com casas decimais
    [null, ""],
    [undefined, ""],
])("valor(%s)", (n, texto) => {
    expect(valor(n)).toBe(texto);
});

it.each([[184.7, "+184,70"], [-3, "\u22123,00"], [0, "0,00"], [-1234.5, "\u22121.234,50"], [-0.001, "0,00"]])(
    "diferenca(%s)",
    (n, texto) => {
        expect(diferenca(n)).toBe(texto);
    },
);

it.each([
    ["2026-12-23", "23/12/2026"],
    ["2026-12-23T12:00:00Z", "23/12/2026"],
    ["2026-12-24 01:30:00", "23/12/2026"], // como o SQLite grava: UTC, sem dizer o fuso
    ["não é data", ""],
    ["", ""],
    [null, ""],
    [undefined, ""],
])("data(%s) no fuso de São Paulo", (iso, texto) => {
    vi.stubEnv("TZ", "America/Sao_Paulo");
    expect(data(iso)).toBe(texto);
});

it.each([
    ["2026-12-24 01:30:00", "23/12/2026, 22:30"],
    ["não é data", ""],
    [null, ""],
])("dataEHora(%s) no fuso de São Paulo", (iso, texto) => {
    vi.stubEnv("TZ", "America/Sao_Paulo");
    expect(dataEHora(iso)).toBe(texto);
});
