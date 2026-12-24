import { expect, it } from "vitest";
import { guardarArquivos, pegarArquivos } from "./arquivosPendentes";

const arquivo = (nome: string) => new File(["x"], nome);

it("entrega os arquivos soltos uma vez, com o lado", () => {
    const soltos = [arquivo("livro_12.xlsx"), arquivo("livro_12b.xlsx")];
    guardarArquivos("FISCAL", soltos);
    expect(pegarArquivos()).toEqual({ lado: "FISCAL", arquivos: soltos });
    expect(pegarArquivos()).toBeNull();
});

it("soltar de novo antes de a outra tela abrir vale pelo último", () => {
    guardarArquivos("FISCAL", [arquivo("a.xlsx")]);
    guardarArquivos("CONTABIL", [arquivo("b.xlsx")]);
    expect(pegarArquivos()).toMatchObject({ lado: "CONTABIL", arquivos: [{ name: "b.xlsx" }] });
});
