import { expect, it, vi } from "vitest";
import api from "./api";
import { ingestBase } from "./baseService";

vi.mock("./api", () => ({ default: { post: vi.fn() } }));

it("o pedido diz se é da leitura automática ou se a pessoa confirmou; senão, não diz nada", () => {
    void ingestBase(3, { automatica: true });
    void ingestBase(3, { reler: true });
    void ingestBase(3);
    expect(vi.mocked(api.post).mock.calls).toEqual([
        ["/bases/3/ingest", { automatica: true }],
        ["/bases/3/ingest", { reler: true }],
        ["/bases/3/ingest", {}],
    ]);
});
