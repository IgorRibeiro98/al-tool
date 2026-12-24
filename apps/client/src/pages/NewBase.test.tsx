// Sai na Task 16, junto com a tela antiga.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { guardarArquivos, pegarArquivos } from "@/lib/arquivosPendentes";
import { fetchBaseSubtypes } from "@/services/baseService";
import NewBase from "./NewBase";

vi.mock("@/services/baseService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const arquivo = (nome: string) => new File(["x"], nome);

beforeEach(() => {
    vi.resetAllMocks();
    pegarArquivos();
    vi.mocked(fetchBaseSubtypes).mockResolvedValue({ data: { data: [] } } as never);
});

function abrir(endereco: string) {
    render(
        <StrictMode>
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter initialEntries={[endereco]}>
                    <NewBase />
                </MemoryRouter>
            </QueryClientProvider>
        </StrictMode>,
    );
}
const valores = (rotulo: RegExp) => screen.getAllByLabelText<HTMLInputElement>(rotulo).map((c) => c.value);
/** O rótulo desta tela não chega ao Select. De cada cartão, o primeiro dos quatro é o Tipo. */
const tipos = () => screen.getAllByRole("combobox").flatMap((c, i) => (i % 4 === 0 ? c.textContent : []));

it("começa com o lado e o período do endereço", () => {
    abrir("/bases/new?lado=FISCAL&periodo=12/2025");
    expect(tipos()).toEqual(["FISCAL"]);
    expect(valores(/^Período/)).toEqual(["12/2025"]);
    expect(valores(/^Nome/)).toEqual([""]);
});

it("um cartão para cada arquivo solto, com o nome tirado do arquivo", async () => {
    guardarArquivos("FISCAL", [arquivo("Livro de Entradas.xlsx"), arquivo("Livro 2.csv")]);
    abrir("/bases/new?lado=FISCAL&periodo=12/2025");
    expect(await screen.findByText("Livro 2.csv")).toBeInTheDocument();
    expect(screen.getByText("Livro de Entradas.xlsx")).toBeInTheDocument();
    expect(valores(/^Nome/)).toEqual(["Livro de Entradas", "Livro 2"]);
    expect(valores(/^Período/)).toEqual(["12/2025", "12/2025"]);
    expect(tipos()).toEqual(["FISCAL", "FISCAL"]);
});

it("arquivo de um tipo que o app não lê fica de fora, e a tela diz", async () => {
    guardarArquivos("CONTABIL", [arquivo("razao.pdf"), arquivo("razao.xlsx")]);
    abrir("/bases/new?lado=CONTABIL");
    expect(await screen.findByText("razao.xlsx")).toBeInTheDocument();
    expect(valores(/^Nome/)).toEqual(["razao"]);
    expect(toast.error).toHaveBeenCalledWith("PDF não é aceito. Exporte o relatório em Excel ou TXT.");
});

it("sem endereço nem arquivos, começa vazia como sempre", () => {
    abrir("/bases/new?lado=OUTRO");
    expect(tipos()).toEqual(["Selecione o tipo"]);
    expect(valores(/^Período/)).toEqual([""]);
});
