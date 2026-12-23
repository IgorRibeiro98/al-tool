import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ConciliacaoDetails from "./ConciliacaoDetails";

const api = vi.hoisted(() => ({ status: "RUNNING" }));

// Como o backend: enquanto a rodada não termina, o resultado vem vazio.
vi.mock("@/services/api", () => {
    const linha = { origem: "A", row_id: 0, grupo: "Grupo da linha", status: "01_Conciliado" };
    const responder = (url: string) => {
        const pronto = api.status === "DONE";
        if (url.endsWith("/resultado")) return { data: pronto ? [linha] : [], totalPages: pronto ? 1 : 0, keys: [] };
        if (url.startsWith("/conciliacoes/")) return { job: { id: 3, status: api.status, etapas: ["conciliacao"] }, metrics: null };
        return { data: [] };
    };
    return { API_BASE_URL: "/api", default: { get: vi.fn(async (url: string) => ({ data: responder(url) })) } };
});

afterEach(() => vi.useRealTimers());

it("aberta durante a rodada, mostra as linhas quando ela termina, sem ação do usuário", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter initialEntries={["/conciliacoes/3"]}>
                <Routes>
                    <Route path="/conciliacoes/:id" element={<ConciliacaoDetails />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    expect(await screen.findByText("Nenhuma linha para mostrar")).toBeInTheDocument();

    api.status = "DONE";
    await act(() => vi.advanceTimersByTimeAsync(5000)); // a próxima consulta automática do job
    expect(await screen.findByText("Grupo da linha")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma linha para mostrar")).not.toBeInTheDocument();
});
