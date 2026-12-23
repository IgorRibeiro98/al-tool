import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const pasta = path.resolve(__dirname, "../components/ui");
// sidebar.tsx sai do app junto com a barra lateral.
const arquivos = readdirSync(pasta).filter((nome) => nome.endsWith(".tsx") && nome !== "sidebar.tsx");

// Recebem o foco ao abrir e não são controles: quem mostra o foco é o que está dentro.
const CONTEINERES = ["alert-dialog.tsx", "dialog.tsx", "hover-card.tsx", "popover.tsx", "sheet.tsx"];
// Itens de menu, de lista e de comando mostram o foco pelo fundo.
const FOCO_PELO_FUNDO = /(?<![\w-])focus:bg-|data-\[selected='?true'?\]:bg-/;

/** O que, nas classes, apaga ou troca o contorno de foco do index.css. */
function semContorno(codigo: string, conteiner = false): string[] {
    const trocado = codigo.match(/focus(-visible)?:(outline-(none|0)|ring)[\w-]*/g) ?? [];
    const apagado = codigo
        .split("\n")
        .filter((linha) => /(?<![\w:-])outline-(none|0)(?![\w-])/.test(linha) && !conteiner && !FOCO_PELO_FUNDO.test(linha));
    return [...trocado, ...apagado.map((linha) => linha.trim())];
}

it.each(arquivos)("%s deixa o foco com o contorno do index.css", (nome) => {
    expect(semContorno(readFileSync(path.join(pasta, nome), "utf8"), CONTEINERES.includes(nome))).toEqual([]);
});

it.each([
    '"focus-visible:ring-2"',
    '"focus:ring"',
    '"focus:outline-none"',
    '"focus-visible:outline-0"',
    '"flex h-11 outline-none placeholder:text-muted-foreground"',
])("percebe %s", (classes) => {
    expect(semContorno(classes)).toHaveLength(1);
});

it("aceita apagar o contorno onde o foco aparece de outro jeito", () => {
    expect(semContorno('"px-2 outline-none focus:bg-accent"')).toEqual([]);
    expect(semContorno(`"px-2 outline-none data-[selected='true']:bg-accent"`)).toEqual([]);
    expect(semContorno('"rounded-md border outline-none"', true)).toEqual([]);
});
