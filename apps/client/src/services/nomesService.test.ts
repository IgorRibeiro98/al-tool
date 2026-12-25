import { afterEach, expect, it, vi } from "vitest";
import api from "./api";
import { confirmarNomes, fetchRegrasQueServem } from "./nomesService";

afterEach(() => vi.restoreAllMocks());

it("gravar os nomes desiste depois de 30 segundos sem resposta", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
    const pedido = { etapas: [], confirmadas: [] } as never;
    await confirmarNomes(pedido);
    expect(post).toHaveBeenCalledWith("/conciliacoes/nomes", pedido, { timeout: 30_000 });
});

it("as regras que servem: cada base do seu lado, e 5 segundos de espera", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: {} });
    await fetchRegrasQueServem([1, 3], [2]);
    const [endereco, opcoes] = get.mock.lastCall!;
    expect(api.getUri({ url: endereco, params: opcoes!.params })).toBe("/api/conciliacoes/regras-que-servem?a=1&a=3&b=2");
    expect(opcoes!.timeout).toBe(5_000);
});
