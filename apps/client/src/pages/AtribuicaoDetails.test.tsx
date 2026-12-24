import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { getRun, startRun } from "@/services/atribuicaoService";
import { fetchAvisos } from "@/services/avisosService";
import { fetchBases } from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import AtribuicaoDetails from "./AtribuicaoDetails";

vi.mock("@/services/atribuicaoService", async (original) => ({
    ...(await original<object>()),
    getRun: vi.fn(),
    startRun: vi.fn(),
}));
vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");

const resposta = (data: unknown) => ({ data }) as never;

it("iniciar uma atribuição faz o app acompanhar a base que ela vai mudar", async () => {
    const atribuicao = { id: 1, nome: "Notas", status: "CREATED", mode_write: "OVERWRITE", selected_columns: ["nota"], keys: [] };
    vi.mocked(getRun).mockResolvedValue(resposta(atribuicao));
    vi.mocked(startRun).mockResolvedValue(resposta({}));
    vi.mocked(fetchAvisos).mockResolvedValue([]);
    vi.mocked(fetchBases).mockResolvedValue(resposta({ data: [] }));
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } })}>
            <MemoryRouter initialEntries={["/atribuicoes/1"]}>
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="atribuicoes/:id" element={<AtribuicaoDetails />} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Iniciar Execução" }));
    await waitFor(() => expect(fetchBases).toHaveBeenCalledTimes(2));
});
