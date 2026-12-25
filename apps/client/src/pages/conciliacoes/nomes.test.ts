import { expect, it } from "vitest";
import type { ColunaComOutroNome, NomesDaBase } from "@/services/nomesService";
import { agrupar, jaValem, porConferir, tituloDoPainel, tituloDosConferidos } from "./nomes";

const coluna = (nome: string, campos: Partial<ColunaComOutroNome> = {}): ColunaComOutroNome => ({
    coluna: nome,
    titulo: nome,
    papel: "chave",
    regras: ["conciliacao"],
    dinheiro: false,
    situacao: "reconhecida",
    usar: `${nome}_novo`,
    tituloUsar: `${nome} novo`,
    sugestoes: [],
    ...campos,
});
const CINCO = ["a", "b", "c", "d", "e"].map((c) => coluna(c));
const base = (baseId: number, nome: string, colunas = CINCO, lado: NomesDaBase["lado"] = "b"): NomesDaBase => ({ lado, baseId, base: nome, colunas });
const LIVRO_A = base(1, "Livro A, 02/2030");
const LIVRO_B = base(2, "Livro B, 02/2030");
const titulos = (...bases: NomesDaBase[]) => agrupar(bases).map(tituloDoPainel);

it("o título diz quantas colunas mudaram e, com mais de uma base, em quais", () => {
    expect(titulos(LIVRO_A)).toEqual(["5 colunas mudaram de nome nesta base"]);
    expect(titulos(base(1, "Livro A", [coluna("a")]))).toEqual(["1 coluna mudou de nome nesta base"]);
    expect(titulos(LIVRO_A, LIVRO_B)).toEqual(["5 colunas mudaram de nome em Livro A, 02/2030 e Livro B, 02/2030"]);
    // A vírgula já separa o nome do período.
    expect(titulos(LIVRO_A, LIVRO_B, base(3, "Livro C, 02/2030"))).toEqual([
        "5 colunas mudaram de nome em Livro A, 02/2030; Livro B, 02/2030 e Livro C, 02/2030",
    ]);
});

it("a sem título com o nome da regra não mudou de nome: falta conferir", () => {
    const col2 = coluna("col_2", { usar: "col_2", tituloUsar: "col_2" });
    expect(titulos(base(1, "Livro A", [col2]))).toEqual(["1 coluna para conferir nesta base"]);
    expect(titulos(base(1, "Livro A, 02/2030", [col2, coluna("b")]), base(2, "Livro B, 02/2030", [col2, coluna("b")]))).toEqual([
        "2 colunas para conferir em Livro A, 02/2030 e Livro B, 02/2030",
    ]);
});

it("confirmada com o nome da regra, ela sai da conferência, e isso quer dizer que já vale", () => {
    const col2 = { baseId: 1, coluna: "col_2", usar: "col_2" };
    expect(jaValem([], [col2])).toBe(true);
    expect(jaValem([base(1, "Livro A", [coluna("col_2", { usar: "col_2" })])], [col2])).toBe(false);
    expect(jaValem([], [{ ...col2, usar: "col_3" }])).toBe(false);
});

it("as já lembradas não estão por conferir, nem entram na conta", () => {
    const [grupo] = agrupar([base(1, "Livro A", [coluna("a", { situacao: "lembrada" }), coluna("b"), coluna("c", { situacao: "escolher", usar: null })])]);
    expect(porConferir(grupo).map((c) => c.coluna)).toEqual(["b", "c"]);
    expect(tituloDoPainel(grupo)).toBe("2 colunas mudaram de nome nesta base");
});

it("junta as bases com a mesma mudança, mesmo com exemplos diferentes", () => {
    const comExemplos = (...exemplos: string[]) => [
        coluna("a", { situacao: "escolher", usar: null, tituloUsar: null, sugestoes: [{ coluna: "x", titulo: "X", exemplos }] }),
    ];
    const grupos = agrupar([base(1, "Livro A", comExemplos("1,00")), base(2, "Livro B", comExemplos("2,00", "3,00"))]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].bases).toEqual([
        { id: 1, nome: "Livro A" },
        { id: 2, nome: "Livro B" },
    ]);
});

it("separa as que têm outra coluna no lugar, e as de lados diferentes", () => {
    const outra = CINCO.map((c, i) => (i === 0 ? { ...c, usar: "z" } : c));
    expect(agrupar([LIVRO_A, base(2, "Livro B", outra)])).toHaveLength(2);
    expect(agrupar([LIVRO_A, base(2, "Razão", CINCO, "a")])).toHaveLength(2);
});

it("a linha das já conferidas conta só elas e, com mais de uma base, diz em quais", () => {
    const lembrada = (nome: string) => coluna(nome, { situacao: "lembrada" });
    const frases = (...bases: NomesDaBase[]) => agrupar(bases).map(tituloDosConferidos);
    expect(frases(base(1, "Livro A", [lembrada("a"), coluna("b")]))).toEqual(["1 coluna com outro nome, já conferida"]);
    const duas = [lembrada("a"), lembrada("b")];
    expect(frases(base(1, "Livro A, 02/2030", duas), base(2, "Livro B, 02/2030", duas))).toEqual([
        "2 colunas com outro nome em Livro A, 02/2030 e Livro B, 02/2030, já conferidas",
    ]);
});
