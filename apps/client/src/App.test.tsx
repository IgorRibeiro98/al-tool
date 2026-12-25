import { cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import api from "@/services/api";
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
    expect(await screen.findByRole("heading", { level: 1, name: "Comece pelas duas bases" }, { timeout: 5_000 })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
}, 20_000);

it("sem nada cadastrado, Regras convida a criar a primeira, e cada tipo abre pela lista", async () => {
    abrir("/regras");
    expect(await screen.findByRole("heading", { level: 1, name: "Ainda não há regra de conciliação" }, { timeout: 5_000 })).toBeInTheDocument();
    const lista = screen.getByRole("navigation", { name: "Regras" });
    const enderecos = within(lista).getAllByRole("link").map((a) => a.getAttribute("href")!);
    expect(enderecos).toHaveLength(6);
    for (const endereco of enderecos) {
        cleanup();
        abrir(endereco);
        expect(await screen.findByRole("heading", { level: 1, name: /^Nov[ao] / }, { timeout: 5_000 })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Regras", current: "page" })).toBeInTheDocument();
    }
}, 20_000);

it("a tela que quebra ao aparecer diz isso em português, e leva a Conciliações", async () => {
    const console_ = vi.spyOn(console, "error").mockImplementation(() => {});
    const original = vi.mocked(api.get).getMockImplementation()!;
    // Uma resposta que a tela não espera.
    vi.mocked(api.get).mockImplementation(async (url: string) => (url === "/bases" ? { data: { data: [null], total: 1, totalPages: 1 } } : original(url)));
    try {
        abrir("/bases");
        expect(await screen.findByRole("heading", { level: 1, name: "Esta página não abriu" }, { timeout: 5_000 })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Recarregar" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Ir para Conciliações" })).toHaveAttribute("href", "/");
        expect(document.body).not.toHaveTextContent(/Unexpected|TypeError|null/);
    } finally {
        vi.mocked(api.get).mockImplementation(original);
        console_.mockRestore();
    }
}, 20_000);
