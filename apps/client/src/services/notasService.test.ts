import { afterEach, expect, it } from "vitest";
import api from "./api";
import { fetchNota, fetchNotas } from "./notasService";

const adaptador = api.defaults.adapter;
afterEach(() => {
    api.defaults.adapter = adaptador;
});

/** O endereço que o axios monta, como chega ao backend. */
async function endereco(pedir: () => Promise<unknown>) {
    let url = "";
    api.defaults.adapter = async (config) => {
        url = api.getUri(config);
        return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };
    await pedir();
    return url;
}

it("cada coluna vai num parâmetro repetido, sem colchetes", async () => {
    const url = await endereco(() =>
        fetchNotas(3, { page: 2, situacao: "dif", colunasA: ["nota", "data"], colunasB: ["cfop"] }),
    );
    expect(url).toBe("/api/conciliacoes/3/notas?page=2&situacao=dif&colunasA=nota&colunasA=data&colunasB=cfop");
});

it('o grupo vazio vai na URL: é o filtro "Sem marca"', async () => {
    expect(await endereco(() => fetchNotas(4, { page: 1, grupo: "", lado: "a" }))).toBe(
        "/api/conciliacoes/4/notas?page=1&grupo=&lado=a",
    );
});

it("o detalhe da nota pede as colunas do mesmo jeito", async () => {
    expect(await endereco(() => fetchNota(3, "A12", { colunasA: ["nota", "data"], colunasB: [] }))).toBe(
        "/api/conciliacoes/3/notas/A12?colunasA=nota&colunasA=data",
    );
});
