import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const pasta = path.resolve(__dirname, "../components/ui");
// sidebar.tsx sai do app junto com a barra lateral.
const arquivos = readdirSync(pasta).filter((nome) => nome.endsWith(".tsx") && nome !== "sidebar.tsx");

it.each(arquivos)("%s deixa o foco com o contorno do index.css", (nome) => {
    const classes = readFileSync(path.join(pasta, nome), "utf8").match(/focus(-visible)?:(outline-none|ring-)[\w-]*/g);
    expect(classes ?? []).toEqual([]);
});
