import { expect, it, vi } from "vitest";
import api from "./api";
import { ingestBase } from "./baseService";

vi.mock("./api", () => ({ default: { post: vi.fn() } }));

it("só a leitura automática se identifica: o servidor recusa a dela, e não a de quem pediu", () => {
    void ingestBase(3, { automatica: true });
    void ingestBase(3);
    expect(vi.mocked(api.post).mock.calls).toEqual([
        ["/bases/3/ingest", { automatica: true }],
        ["/bases/3/ingest", {}],
    ]);
});
