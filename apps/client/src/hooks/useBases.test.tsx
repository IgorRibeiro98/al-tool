import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { novoQueryClient } from "@/lib/queryClient";
import { fetchBases, getBaseColumns } from "@/services/baseService";
import { useBasesQuery, useColunasDasBases } from "./useBases";

vi.mock("@/services/baseService");

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => void vi.useRealTimers());

it("quem volta para a janela vê o que outra mudou nas bases, e só a lista é buscada", async () => {
    const vazia = { data: { data: [] } } as never;
    vi.mocked(fetchBases).mockResolvedValue(vazia);
    vi.mocked(getBaseColumns).mockResolvedValue(vazia);
    const cache = novoQueryClient();
    const comCache = ({ children }: { children: ReactNode }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>;
    renderHook(() => [useBasesQuery(), useColunasDasBases([1])], { wrapper: comCache });
    await waitFor(() => expect([fetchBases, getBaseColumns].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 1]));

    await act(() => vi.advanceTimersByTimeAsync(70_000));
    await act(async () => void window.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(fetchBases).toHaveBeenCalledTimes(2));
    expect(getBaseColumns).toHaveBeenCalledTimes(1);
});
