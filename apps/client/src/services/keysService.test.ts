import { expect, it, vi } from "vitest";
import api from "./api";
import { fetchKeys } from "./keysService";
import { fetchKeysPairs } from "./keysPairsService";

vi.mock("./api", () => ({ default: { get: vi.fn() } }));

it("as chaves vêm todas: sem dizer quantas, viriam só as 100 primeiras", () => {
    void fetchKeys();
    void fetchKeysPairs();
    expect(vi.mocked(api.get).mock.calls).toEqual([
        ["/keys", { params: { pageSize: 1000 } }],
        ["/keys-pairs", { params: { pageSize: 1000 } }],
    ]);
});
