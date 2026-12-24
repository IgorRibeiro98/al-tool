import { beforeEach, expect, it } from "vitest";
import { colunasVisiveis, completarPadrao, gravarEscolha, lerEscolha, quantasCabem, trocarColuna } from "./colunasVisiveis";

const coluna = (nome: string, padrao = false) => ({ nome, titulo: nome, monetaria: false, padrao });
const TODAS = [coluna("nota", true), coluna("data", true), coluna("fornecedor"), coluna("documento"), coluna("cfop")];
const nomes = (...args: Parameters<typeof colunasVisiveis>) => colunasVisiveis(...args).map((c) => c.nome);

beforeEach(() => localStorage.clear());

it("sem escolha, mostra as de saída", () => {
    expect(nomes(TODAS, null, 3)).toEqual(["nota", "data"]);
});

it("a escolha ganha das de saída e fica na ordem da lista", () => {
    expect(nomes(TODAS, ["cfop", "nota"], 3)).toEqual(["nota", "cfop"]);
});

it("corta no que cabe, com ou sem escolha", () => {
    expect(nomes(TODAS, null, 1)).toEqual(["nota"]);
    expect(nomes(TODAS, ["nota", "data", "fornecedor", "documento"], 3)).toEqual(["nota", "data", "fornecedor"]);
});

it("quando não cabem todas, saem as últimas escolhidas, e não as últimas da base", () => {
    expect(nomes(TODAS, ["cfop", "documento", "nota", "data"], 3)).toEqual(["nota", "documento", "cfop"]);
    expect(nomes(TODAS, ["cfop", "nota"], 1)).toEqual(["cfop"]);
});

it.each([
    ["marcar põe no fim", ["nota", "cfop"], "data", ["nota", "cfop", "data"]],
    ["desmarcar tira só ela", ["nota", "cfop", "data"], "cfop", ["nota", "data"]],
    ["sem escolha, parte das de saída", null, "cfop", ["nota", "data", "cfop"]],
    ["desmarcar a última deixa nenhuma", ["nota"], "nota", []],
    ["as de outra base continuam guardadas", ["de_outra", "nota"], "cfop", ["de_outra", "nota", "cfop"]],
    ["com só as de outra base, parte das de saída", ["de_outra"], "data", ["de_outra", "nota"]],
    ["sem nenhuma desta base, as de outra não trazem as de saída de volta", ["de_outra", "nota"], "nota", []],
] as const)("%s", (_, escolhidas, nome, depois) => {
    expect(trocarColuna(TODAS, escolhidas && [...escolhidas], nome)).toEqual(depois);
});

it("ignora coluna que a base não tem; se não sobra nenhuma, valem as de saída", () => {
    expect(nomes(TODAS, ["coluna_de_outra_base", "documento"], 3)).toEqual(["documento"]);
    expect(nomes(TODAS, ["coluna_de_outra_base"], 3)).toEqual(["nota", "data"]);
});

it("completa as de saída com as primeiras da base, sem as de valor", () => {
    const poucas = [coluna("situacao", true), { ...coluna("total"), monetaria: true }, coluna("nota"), coluna("data"), coluna("cfop")];
    const deSaida = (ate: number) => completarPadrao(poucas, ate).filter((c) => c.padrao).map((c) => c.nome);
    expect(deSaida(3)).toEqual(["situacao", "nota", "data"]);
    expect(deSaida(1)).toEqual(["situacao"]);
    expect(completarPadrao(poucas, 3).map((c) => c.nome)).toEqual(poucas.map((c) => c.nome));
});

it("quem desmarcou todas fica só com o valor", () => {
    expect(nomes(TODAS, [], 3)).toEqual([]);
});

it.each([
    [900, 2],
    [999, 2],
    [1000, 3],
    [1400, 3],
    [1401, 5],
    [1920, 5],
])("em %dpx cabem %d por lado", (largura, quantas) => {
    expect(quantasCabem(largura)).toBe(quantas);
});

it("a escolha é guardada por regra", () => {
    const escolha = { a: ["nota"], b: ["cfop"] };
    gravarEscolha(7, escolha);
    expect(localStorage.getItem("colunas:7")).toBe(JSON.stringify(escolha));
    expect(lerEscolha(7)).toEqual(escolha);
    expect(lerEscolha(8)).toBeNull();
});

it("sem regra, nada é guardado nem lido", () => {
    localStorage.setItem("colunas:null", JSON.stringify({ a: ["nota"], b: [] }));
    expect(lerEscolha(null)).toBeNull();
    gravarEscolha(null, { a: ["data"], b: [] });
    expect(localStorage).toHaveLength(1);
});

it.each(["{", "null", "[]", '"nota"', '{"a":["nota"]}', '{"a":"nota","b":[]}', '{"a":[1],"b":[]}'])(
    "dado corrompido não vale: %s",
    (texto) => {
        localStorage.setItem("colunas:7", texto);
        expect(lerEscolha(7)).toBeNull();
    },
);
