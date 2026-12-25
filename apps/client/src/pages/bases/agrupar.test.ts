import { expect, it } from "vitest";
import { agruparPorPeriodo } from "./agrupar";

let id = 0;
/** `chave` é o que a API devolve em `periodoChave`. */
const base = (tipo: BaseType, nome: string, periodo: string | null, chave: string | null = null): Base => ({
    id: ++id,
    tipo,
    nome,
    periodo,
    periodoChave: chave,
});
const contabil = (nome: string, periodo: string | null, chave?: string) => base("CONTABIL", nome, periodo, chave);
const fiscal = (nome: string, periodo: string | null, chave?: string) => base("FISCAL", nome, periodo, chave);
const nomes = (bases: Base[]) => bases.map((b) => b.nome);

it("12/2025, 12-2025 e 2025-12 são o mesmo período", () => {
    const grupos = agruparPorPeriodo(
        [contabil("Razão", "12/2025", "2025-12"), fiscal("Entradas", "12-2025", "2025-12"), fiscal("Saídas", "2025-12", "2025-12")],
        "",
    );
    expect(grupos).toHaveLength(1);
    expect(grupos[0]).toMatchObject({ rotulo: "12/2025", mes: true, falta: null });
    expect(nomes(grupos[0].a)).toEqual(["Razão"]);
    expect(nomes(grupos[0].b)).toEqual(["Entradas", "Saídas"]);
});

it("quem diz se é mês e ano é a API, e não o texto", () => {
    expect(agruparPorPeriodo([contabil("Razão", "12/2025", undefined)], "")).toMatchObject([{ rotulo: "12/2025", mes: false }]);
});

it("meses do mais novo ao mais antigo, depois os textos livres e, por fim, os sem período", () => {
    const grupos = agruparPorPeriodo(
        [
            contabil("A", null),
            contabil("B", "Safra 24"),
            contabil("C", "11/2025", "2025-11"),
            contabil("D", "1º tri 2025"),
            contabil("E", "01/2026", "2026-01"),
            contabil("F", "  "),
        ],
        "",
    );
    expect(grupos.map((g) => g.rotulo)).toEqual(["01/2026", "11/2025", "1º tri 2025", "Safra 24", "Sem período"]);
    expect(nomes(grupos[4].a)).toEqual(["A", "F"]);
    expect(new Set(grupos.map((g) => g.chave)).size).toBe(5);
});

it("o texto livre é o mesmo sem ligar para maiúscula e espaço nas pontas", () => {
    const grupos = agruparPorPeriodo([contabil("Razão", "1º tri 2025"), fiscal("Livro", " 1º TRI 2025 ")], "");
    expect(grupos).toHaveLength(1);
    expect(grupos[0]).toMatchObject({ rotulo: "1º tri 2025", mes: false });
});

it("as do mesmo lado ficam em ordem de nome", () => {
    const [grupo] = agruparPorPeriodo(["Saídas", "Énergia", "Entradas"].map((n) => fiscal(n, "12/2025", "2025-12")), "");
    expect(nomes(grupo.b)).toEqual(["Énergia", "Entradas", "Saídas"]);
});

it("falta o lado sem base nenhuma, e só quando o período é um mês", () => {
    const faltas = (...bases: Base[]) => agruparPorPeriodo(bases, "").map((g) => g.falta);
    expect(faltas(contabil("Razão", "12/2025", "2025-12"))).toEqual(["b"]);
    expect(faltas(fiscal("Livro", "12/2025", "2025-12"))).toEqual(["a"]);
    expect(faltas(contabil("Razão", "1º tri 2025"), contabil("Razão", null))).toEqual([null, null]);
});

it("o filtro olha o nome, sem ligar para acento nem maiúscula, e tira o período que ficou sem nada", () => {
    const bases = [contabil("Razão 223", "12/2025", "2025-12"), contabil("Impostos", "11/2025", "2025-11"), contabil("RAZAO 224", "10/2025", "2025-10")];
    expect(agruparPorPeriodo(bases, " razao ").map((g) => g.rotulo)).toEqual(["12/2025", "10/2025"]);
    expect(agruparPorPeriodo(bases, "RAZÃO").map((g) => g.rotulo)).toEqual(["12/2025", "10/2025"]);
    expect(agruparPorPeriodo(bases, "12/2025")).toEqual([]);
    expect(agruparPorPeriodo(bases, "  ")).toHaveLength(3);
});

it("lado que o filtro escondeu fica vazio, mas não está faltando", () => {
    const bases = [contabil("Razão", "12/2025", "2025-12"), fiscal("Livro", "12/2025", "2025-12"), contabil("Razão", "11/2025", "2025-11")];
    const [dezembro, novembro] = agruparPorPeriodo(bases, "razão");
    expect(dezembro).toMatchObject({ b: [], falta: null });
    expect(novembro).toMatchObject({ b: [], falta: "b" });
});
