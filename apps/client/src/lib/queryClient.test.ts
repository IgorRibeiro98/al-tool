import { MutationObserver, onlineManager } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { novoQueryClient } from "./queryClient";

afterEach(() => onlineManager.setOnline(true));

it("sem internet, o app continua falando com o servidor, que é local", async () => {
    onlineManager.setOnline(false);
    const cache = novoQueryClient();
    const buscar = vi.fn(async () => "lido");
    const gravar = vi.fn(async () => "gravado");
    void cache.fetchQuery({ queryKey: ["bases"], queryFn: buscar });
    void new MutationObserver(cache, { mutationFn: gravar }).mutate();
    await vi.waitFor(() => expect([buscar, gravar].map((f) => f.mock.calls.length)).toEqual([1, 1]));
});
