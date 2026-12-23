import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const pasta = path.resolve(__dirname, "../components/ui");
const arquivos = readdirSync(pasta).filter((nome) => nome.endsWith(".tsx"));

// Recebem o foco ao abrir e não são controles: quem mostra o foco é o que está dentro.
const CONTEINERES = ["hover-card.tsx", "popover.tsx"];
// Os itens mostram o foco só pelo fundo. Nenhuma tela usa estes arquivos.
const SO_PELO_FUNDO = ["command.tsx", "context-menu.tsx", "menubar.tsx"];
const FUNDO = /(?<![\w-])focus:bg-|data-\[selected='?true'?\]:bg-/;

/** O que, nas classes, apaga ou troca o contorno de foco do index.css. */
function semContorno(codigo: string, nome = ""): string[] {
    const permitido = (linha: string) => CONTEINERES.includes(nome) || (SO_PELO_FUNDO.includes(nome) && FUNDO.test(linha));
    const trocado = codigo.match(/focus(-visible)?:(outline-(none|0)|ring)[\w-]*/g) ?? [];
    const apagado = codigo
        .split("\n")
        .filter((linha) => /(?<![\w:-])outline-(none|0)(?![\w-])/.test(linha) && !permitido(linha));
    return [...trocado, ...apagado.map((linha) => linha.trim())];
}
const ler = (nome: string) => readFileSync(path.join(pasta, nome), "utf8");

it.each(arquivos)("%s deixa o foco com o contorno do index.css", (nome) => {
    expect(semContorno(ler(nome), nome)).toEqual([]);
});

it.each([
    ["dropdown-menu.tsx", 4],
    ["select.tsx", 1],
])("os itens de %s desenham o contorno por dentro, onde o menu não o corta", (nome, itens) => {
    const linhas = ler(nome).split("\n").filter((linha) => FUNDO.test(linha));
    expect(linhas).toHaveLength(itens);
    for (const linha of linhas) expect(linha).toMatch(/(?<![\w:-])-outline-offset-2(?![\w-])/);
});

it.each([
    '"focus-visible:ring-2"',
    '"focus:ring"',
    '"focus:outline-none"',
    '"focus-visible:outline-0"',
    '"flex h-11 outline-none placeholder:text-muted-foreground"',
    '"px-2 outline-none focus:bg-accent"',
])("percebe %s", (classes) => {
    expect(semContorno(classes)).toHaveLength(1);
});

it("aceita apagar o contorno só onde o foco aparece de outro jeito", () => {
    expect(semContorno('"px-2 outline-none focus:bg-accent"', "menubar.tsx")).toEqual([]);
    expect(semContorno(`"px-2 outline-none data-[selected='true']:bg-accent"`, "command.tsx")).toEqual([]);
    expect(semContorno('"h-11 outline-none"', "command.tsx")).toHaveLength(1);
    expect(semContorno('"rounded-md border outline-none"', "popover.tsx")).toEqual([]);
});
