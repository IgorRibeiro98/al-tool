import { afterEach, expect, it, vi } from "vitest";
import api from "./api";
import { confirmarNomes } from "./nomesService";

afterEach(() => vi.restoreAllMocks());

it("gravar os nomes desiste depois de 30 segundos sem resposta", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
    const pedido = { etapas: [], confirmadas: [] } as never;
    await confirmarNomes(pedido);
    expect(post).toHaveBeenCalledWith("/conciliacoes/nomes", pedido, { timeout: 30_000 });
});
