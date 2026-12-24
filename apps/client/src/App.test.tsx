import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import App from "./App";

// API sem nada cadastrado. As listas de /configs vêm sem envelope.
vi.mock("@/services/api", () => {
    const responder = (url: string) => {
        if (url === "/license/status") return { status: "active", expiresAt: null };
        return url.startsWith("/configs/") ? [] : { data: [], total: 0, totalPages: 0 };
    };
    return { API_BASE_URL: "/api", default: { get: vi.fn(async (url: string) => ({ data: responder(url) })) } };
});

beforeEach(() => localStorage.clear());

function abrir(rota: string) {
    window.history.pushState({}, "", rota);
    render(<App />);
}

it("o app abre em Conciliações, e o endereço antigo leva para lá", async () => {
    abrir("/conciliacoes");
    expect(await screen.findByRole("heading", { level: 1, name: "Comece pelas duas bases" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
});

it("Regras lista as 7 telas de hoje, e todas abrem", async () => {
    abrir("/regras");
    const lista = await screen.findByRole("list", { name: "Regras" });
    const links = within(lista).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual([
        "Regras de conciliação",
        "Estorno",
        "Cancelamento",
        "Mapeamento",
        "Chaves",
        "Pares de chaves",
        "Subtipos",
    ]);
    for (const endereco of links.map((a) => a.getAttribute("href")!)) {
        cleanup();
        abrir(endereco);
        await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).not.toHaveTextContent("404"));
        expect(screen.getByRole("link", { name: "Regras", current: "page" })).toBeInTheDocument();
    }
}, 20_000);
