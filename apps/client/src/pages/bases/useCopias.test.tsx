import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { expect, it, vi } from "vitest";
import { createDerivedColumn, getDerivedColumnJobs } from "@/services/baseService";
import { useCopias } from "./useCopias";

vi.mock("@/services/baseService");

// No app, o menu leva 120ms para sair, e o segundo clique ainda o encontra. No jsdom ele some na hora.
it("clique duplo em criar cópia pede uma só, e a outra operação continua livre", async () => {
    vi.mocked(getDerivedColumnJobs).mockResolvedValue({ data: { jobs: [] } } as AxiosResponse);
    vi.mocked(createDerivedColumn).mockReturnValue(new Promise(() => {}));
    const cache = new QueryClient();
    const { result } = renderHook(() => useCopias({ id: 1 } as Base, () => {}), {
        wrapper: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
    });
    act(() => {
        result.current.copiar("icms", "ABS");
        result.current.copiar("icms", "ABS");
        result.current.copiar("icms", "INVERTER");
    });
    await waitFor(() => expect(result.current.criando("icms", "INVERTER")).toBe(true));
    expect(vi.mocked(createDerivedColumn).mock.calls).toEqual([
        [1, "icms", "ABS"],
        [1, "icms", "INVERTER"],
    ]);
});
