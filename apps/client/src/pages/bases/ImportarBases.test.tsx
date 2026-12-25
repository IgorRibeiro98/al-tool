import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { guardarArquivos, pegarArquivos } from "@/lib/arquivosPendentes";
import { createBases, fetchBases, fetchBaseSubtypes, ingestBase } from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import ImportarBases from "./ImportarBases";

vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() } }));

const base = (id: number, tipo: BaseType, nome: string, periodo: string | null, campos: Partial<Base> = {}): Base => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return {
        id,
        tipo,
        nome,
        periodo,
        periodoChave: ano ? `${ano}-${mes}` : null,
        tabela_sqlite: `base_${id}_v1`,
        conversion_status: "READY",
        ingest_status: "DONE",
        rowCount: 1034,
        coluna_valor: "valor",
        header_linha_inicial: 6,
        header_coluna_inicial: 28,
        subtype: null,
        created_at: "2026-12-23 12:00:00",
        ...campos,
    };
};
const RAZAO_11 = base(1, "CONTABIL", "Razão 223", "11/2025", { subtype: "Razão" });
const BALANCETE = base(2, "CONTABIL", "Balancete", "10/2025", { subtype: "Balancete", coluna_valor: null, header_linha_inicial: 3, header_coluna_inicial: 2 });
const LIVRO_11 = base(3, "FISCAL", "Livro de Entradas", "11/2025", { header_linha_inicial: 5, header_coluna_inicial: 1 });
const NAO_LIDA = base(4, "CONTABIL", "Nunca lida", "12/2025", { tabela_sqlite: null, ingest_status: "FAILED" });

let servidor: { bases: Base[] };
const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, error?: string) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error } } });

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    pegarArquivos();
    servidor = { bases: [RAZAO_11, BALANCETE, LIVRO_11, NAO_LIDA] };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases, total: servidor.bases.length }));
    vi.mocked(fetchBaseSubtypes).mockResolvedValue(resposta({ data: [{ id: 1, name: "Razão" }, { id: 2, name: "Balancete" }] }));
    vi.mocked(createBases).mockResolvedValue(resposta({ data: [] }));
    vi.mocked(ingestBase).mockResolvedValue(resposta({ jobId: 1, status: "PENDING" }));
});

function Endereco() {
    const { pathname, search } = useLocation();
    const navegar = useNavigate();
    return (
        <>
            <p data-testid="endereco">{pathname + search}</p>
            <button onClick={() => navegar(-1)}>Voltar do navegador</button>
        </>
    );
}
const endereco = () => decodeURIComponent(screen.getByTestId("endereco").textContent!);

function montar(busca = "", antes: string[] = ["/antes"]) {
    const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
    const tela = render(
        <StrictMode>
            <QueryClientProvider client={cache}>
                <MemoryRouter initialEntries={[...antes, `/bases/new${busca}`]}>
                    <Endereco />
                    <Routes>
                        <Route element={<Layout />}>
                            <Route path="bases/new" element={<ImportarBases />} />
                            <Route path="*" element={<p>Outra tela</p>} />
                        </Route>
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>
        </StrictMode>,
    );
    return { usuario: userEvent.setup({ applyAccept: false }), cache, ...tela };
}
type Usuario = ReturnType<typeof userEvent.setup>;

const planilha = (nome: string, lastModified = 1) => new File(["x"], nome, { lastModified });
const contabil = () => screen.getByRole("group", { name: "Contábil" });
const fiscal = () => screen.getByRole("group", { name: "Fiscal" });
const arquivo = (nome: string, lado: HTMLElement = document.body) => within(lado).getByRole("group", { name: nome });
const campo = (nome: string, rotulo: string) => within(arquivo(nome)).getByRole("textbox", { name: rotulo });
const area = (lado: HTMLElement) => within(lado).getByRole("button", { name: /^Solte / });
const botao = (nome: string | RegExp = /^Import/) => screen.getByRole("button", { name: nome });

/** Como o navegador: o arquivo passa por cima e é solto em `alvo`. Devolve se a tela aceitou. */
function soltar(alvo: HTMLElement, ...arquivos: File[]) {
    const eventos = (["dragOver", "drop"] as const).map((tipo) => {
        const evento = createEvent[tipo](alvo, { dataTransfer: { files: arquivos, types: ["Files"] } });
        fireEvent(alvo, evento);
        return evento;
    });
    return eventos.every((e) => e.defaultPrevented);
}

const CAMPOS = ["tipo", "nome", "periodo", "subtype", "reference_base_id", "arquivo", "header_linha_inicial", "header_coluna_inicial"];
/** Um objeto por arquivo, na ordem em que foram enviados. */
const enviado = (vez = 0) => {
    const dados = vi.mocked(createBases).mock.calls[vez][0];
    expect([...new Set(dados.keys())].sort()).toEqual([...CAMPOS].sort());
    return (dados.getAll("arquivo") as File[]).map((_, i) =>
        Object.fromEntries(
            CAMPOS.map((c) => {
                const valor = dados.getAll(c)[i];
                return [c, valor instanceof File ? valor.name : valor];
            }),
        ),
    );
};
const SEM_OPCOES = { subtype: "", reference_base_id: "", header_linha_inicial: "1", header_coluna_inicial: "1" };

const abrirOpcoes = (usuario: Usuario, nome: string) => usuario.click(within(arquivo(nome)).getByRole("button", { name: "Mais opções" }));
async function escolher(usuario: Usuario, nome: string, rotulo: string, opcao: string) {
    await usuario.click(within(arquivo(nome)).getByRole("combobox", { name: rotulo }));
    await usuario.click(await screen.findByRole("option", { name: opcao }));
}

// ---------------------------------------------------------------- o lado, o nome e o período

it("o lado em que o arquivo é solto define o tipo, e tudo vai na mesma ordem", async () => {
    const { usuario } = montar();
    expect(soltar(fiscal(), planilha("Livro de Entradas 12-2025.xlsx"))).toBe(true);
    soltar(contabil(), planilha("razao_122025.xlsx"));
    expect(arquivo("Livro de Entradas 12-2025.xlsx", fiscal())).toBeInTheDocument();
    expect(arquivo("razao_122025.xlsx", contabil())).toBeInTheDocument();
    expect(screen.getByText("2 arquivos prontos para importar.")).toBeInTheDocument();
    await usuario.click(botao("Importar 2 bases"));
    await waitFor(() => expect(createBases).toHaveBeenCalledTimes(1));
    expect(enviado()).toEqual([
        { tipo: "CONTABIL", nome: "razao_122025", periodo: "12/2025", arquivo: "razao_122025.xlsx", ...SEM_OPCOES },
        { tipo: "FISCAL", nome: "Livro de Entradas 12-2025", periodo: "12/2025", arquivo: "Livro de Entradas 12-2025.xlsx", ...SEM_OPCOES },
    ]);
});

it.each(["o título", "um arquivo que já está lá", "a área tracejada"])("soltar sobre %s também conta para a metade", (onde) => {
    montar();
    soltar(fiscal(), planilha("a_122025.csv"));
    const alvo = { "o título": screen.getByRole("heading", { name: "Fiscal" }), "um arquivo que já está lá": campo("a_122025.csv", "Nome"), "a área tracejada": area(fiscal()) }[onde]!;
    fireEvent.dragEnter(alvo, { dataTransfer: { files: [], types: ["Files"] } });
    expect(area(fiscal())).toHaveAttribute("data-sobre");
    expect(area(contabil())).not.toHaveAttribute("data-sobre");
    soltar(alvo, planilha("b_122025.csv"));
    expect(arquivo("b_122025.csv", fiscal())).toBeInTheDocument();
    expect(area(fiscal())).not.toHaveAttribute("data-sobre");
});

it("solto fora das metades, o arquivo não entra nem abre no lugar do app", () => {
    montar();
    const rodape = screen.getByRole("contentinfo");
    const evento = createEvent.drop(rodape, { dataTransfer: { files: [planilha("razao.xlsx")], types: ["Files"] } });
    fireEvent(rodape, evento);
    expect(evento.defaultPrevented).toBe(true);
    expect(screen.queryByRole("group", { name: "razao.xlsx" })).not.toBeInTheDocument();
});

it("sem arrastar: a área abre a escolha de arquivos, com vários de uma vez", async () => {
    const abriu = vi.spyOn(HTMLInputElement.prototype, "click");
    const { usuario } = montar();
    area(fiscal()).focus();
    await usuario.keyboard("{Enter}");
    expect(abriu).toHaveBeenCalledTimes(1);
    const escolha = abriu.mock.contexts[0] as HTMLInputElement;
    expect([escolha.type, escolha.multiple]).toEqual(["file", true]);
    expect(escolha.accept.split(",").sort()).toEqual([".csv", ".txt", ".xls", ".xlsb", ".xlsx"]);
    await usuario.upload(escolha, [planilha("a_122025.txt"), planilha("b_122025.XLSB")]);
    expect(arquivo("a_122025.txt", fiscal())).toBeInTheDocument();
    expect(arquivo("b_122025.XLSB", fiscal())).toBeInTheDocument();
    abriu.mockRestore();
});

it("o arquivo tirado pode ser escolhido de novo", async () => {
    const abriu = vi.spyOn(HTMLInputElement.prototype, "click");
    onTestFinished(() => abriu.mockRestore());
    const { usuario } = montar();
    await usuario.click(area(contabil()));
    const escolha = abriu.mock.contexts[0] as HTMLInputElement;
    const razao = planilha("razao_122025.xlsx");
    await usuario.upload(escolha, razao);
    await usuario.click(botao("Tirar razao_122025.xlsx"));
    expect(screen.queryByRole("group", { name: "razao_122025.xlsx" })).not.toBeInTheDocument();
    // Como o navegador, `upload` não avisa a tela se a escolha é a mesma que o campo já guarda.
    await usuario.upload(escolha, razao);
    expect(arquivo("razao_122025.xlsx", contabil())).toBeInTheDocument();
});

it("os soltos em outra tela já chegam no lado deles, uma vez só", async () => {
    guardarArquivos("FISCAL", [planilha("Livro 1.xlsx"), planilha("Livro 2.csv")]);
    montar("?lado=FISCAL&periodo=12/2025");
    expect(arquivo("Livro 1.xlsx", fiscal())).toBeInTheDocument();
    expect(screen.getAllByRole("group", { name: "Livro 2.csv" })).toHaveLength(1);
    expect(campo("Livro 1.xlsx", "Nome")).toHaveValue("Livro 1");
    expect(campo("Livro 1.xlsx", "Período")).toHaveValue("12/2025");
});

it("o período do endereço vale para o lado que ele diz", () => {
    montar("?lado=FISCAL&periodo=12/2025");
    soltar(fiscal(), planilha("livro.xlsx"));
    soltar(contabil(), planilha("razao.xlsx"), planilha("razao_112025.xlsx"));
    expect(campo("livro.xlsx", "Período")).toHaveValue("12/2025");
    expect(campo("razao.xlsx", "Período")).toHaveValue("");
    expect(campo("razao_112025.xlsx", "Período")).toHaveValue("11/2025");
    expect(screen.queryByText(/O nome do arquivo diz/)).not.toBeInTheDocument();
});

it.each(["?periodo=12/2025", "?periodo=12/2025&lado=OUTRO"])("%s, sem dizer o lado, vale para os dois", (busca) => {
    montar(busca);
    soltar(fiscal(), planilha("livro.xlsx"));
    soltar(contabil(), planilha("razao.xlsx"));
    expect([campo("livro.xlsx", "Período"), campo("razao.xlsx", "Período")].map((c) => (c as HTMLInputElement).value)).toEqual(["12/2025", "12/2025"]);
});

it("o nome diz outro período: fica o do endereço, e um botão usa o do nome", async () => {
    const { usuario } = montar("?lado=CONTABIL&periodo=12/2025");
    soltar(contabil(), planilha("razao_112025.xlsx"), planilha("razao_2025-12.xlsx"));
    const periodo = campo("razao_112025.xlsx", "Período");
    expect(periodo).toHaveValue("12/2025");
    expect(periodo).toHaveAccessibleDescription(expect.stringContaining("O nome do arquivo diz 11/2025"));
    expect(within(arquivo("razao_2025-12.xlsx")).queryByText(/O nome do arquivo diz/)).not.toBeInTheDocument();
    await usuario.click(within(arquivo("razao_112025.xlsx")).getByRole("button", { name: "Usar 11/2025" }));
    expect(periodo).toHaveValue("11/2025");
    expect(periodo).toHaveFocus();
    expect(screen.queryByText(/O nome do arquivo diz/)).not.toBeInTheDocument();
});

it("o nome cita outro período, sem deixar claro qual: a tela pede para conferir, até a pessoa mexer no campo", async () => {
    const { usuario } = montar("?lado=CONTABIL&periodo=12/2025");
    const [umDigito, dois] = ["razao 1-2025.xlsx", "razao_122025_012026.xlsx"];
    const semDuvida = ["razao.xlsx", "razao 12-2025.xlsx", "razao 20-11-2025.xlsx", "conta 3.2025 12-2025.xlsx"];
    soltar(contabil(), ...[umDigito, dois, ...semDuvida].map((nome) => planilha(nome)));
    const CITA = "O nome do arquivo cita outro período. Confira.";
    for (const nome of [umDigito, dois]) {
        expect(campo(nome, "Período")).toHaveValue("12/2025");
        expect(campo(nome, "Período")).toHaveAccessibleDescription(CITA);
        expect(within(arquivo(nome)).queryByRole("button", { name: /^Usar/ })).not.toBeInTheDocument();
    }
    for (const nome of semDuvida) expect(campo(nome, "Período")).not.toHaveAccessibleDescription();
    // Quem conferiu e deixou como estava já respondeu.
    await usuario.type(campo(umDigito, "Período"), "{Backspace}5");
    expect(campo(umDigito, "Período")).toHaveValue("12/2025");
    expect(campo(umDigito, "Período")).not.toHaveAccessibleDescription();
    // No outro lado, o período ainda é o do endereço.
    await usuario.click(within(arquivo(dois)).getByRole("button", { name: "Passar para Fiscal" }));
    expect(campo(dois, "Período")).toHaveValue("12/2025");
    expect(campo(dois, "Período")).toHaveAccessibleDescription(CITA);
});

it("período que não é mês e ano não impede, mas a tela diz o que acontece", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao.xlsx"));
    const periodo = campo("razao.xlsx", "Período");
    await usuario.type(periodo, "12/20");
    expect(screen.queryByText(/fora dos meses/)).not.toBeInTheDocument(); // ainda está digitando
    await usuario.tab();
    expect(periodo).toHaveAccessibleDescription(expect.stringContaining("fora dos meses"));
    await usuario.clear(periodo);
    await usuario.type(periodo, "1º tri");
    expect(periodo).toHaveAccessibleDescription(expect.stringContaining("fora dos meses"));
    expect(periodo).toBeValid();
    await usuario.click(botao("Importar 1 base"));
    await waitFor(() => expect(enviado()[0].periodo).toBe("1º tri"));
});

// ---------------------------------------------------------------- o que falta

it("sem período não envia: o erro fica no campo, e o foco também", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("a_122025.xlsx"), planilha("razao.xlsx"));
    soltar(fiscal(), planilha("livro.xlsx"));
    expect(screen.queryByText("Diga o período, como 11/2025.")).not.toBeInTheDocument();
    expect(screen.getByText("Falta completar 2 de 3 arquivos.")).toBeInTheDocument();
    await usuario.click(botao());
    expect(createBases).not.toHaveBeenCalled();
    const periodo = campo("razao.xlsx", "Período");
    expect(periodo).toBeInvalid();
    expect(periodo).toHaveFocus();
    expect(periodo).toHaveAccessibleDescription(expect.stringContaining("Diga o período, como 11/2025."));
    expect(campo("a_122025.xlsx", "Período")).toBeValid();
    // Um arquivo que chega depois não nasce reclamando.
    soltar(fiscal(), planilha("outro.xlsx"));
    expect(campo("outro.xlsx", "Período")).not.toHaveAttribute("aria-invalid");
    await usuario.type(periodo, "11/2025");
    expect(periodo).toBeValid();
});

it("sem nome não envia", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("a_122025.xlsx"));
    await usuario.clear(campo("a_122025.xlsx", "Nome"));
    await usuario.keyboard("  {Enter}");
    expect(createBases).not.toHaveBeenCalled();
    expect(campo("a_122025.xlsx", "Nome")).toHaveFocus();
    expect(campo("a_122025.xlsx", "Nome")).toHaveAccessibleDescription("Dê um nome à base.");
});

it("sem arquivo, o botão está lá e diz o que falta", async () => {
    const { usuario } = montar("?lado=FISCAL");
    expect(screen.getByText("Falta escolher um arquivo.")).toBeInTheDocument();
    await usuario.click(botao("Importar bases"));
    expect(createBases).not.toHaveBeenCalled();
    expect(area(fiscal())).toHaveFocus();
    expect(area(fiscal())).toHaveAccessibleDescription("Falta escolher um arquivo.");
});

// ---------------------------------------------------------------- mais opções

it("mais opções começa fechada, sem subtipo nem base de referência", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    expect(within(arquivo("razao_122025.xlsx")).getByRole("button", { name: "Mais opções" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    expect(screen.getByRole("combobox", { name: "Subtipo" })).toHaveTextContent("Nenhum");
    expect(screen.getByRole("combobox", { name: "Copiar formato de" })).toHaveTextContent("Nenhuma base");
    expect(campo("razao_122025.xlsx", "Linha do cabeçalho")).toHaveValue("1");
    expect(campo("razao_122025.xlsx", "Coluna inicial")).toHaveValue("A");
});

it("a base de referência preenche o cabeçalho e diz tudo o que vai copiar", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    await usuario.click(await screen.findByRole("combobox", { name: "Copiar formato de" }));
    // Do mesmo lado e já lidas, da mais nova para a mais antiga.
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Nenhuma base", "Razão 223, 11/2025", "Balancete, 10/2025"]);
    await usuario.click(screen.getByRole("option", { name: "Razão 223, 11/2025" }));
    expect(campo("razao_122025.xlsx", "Linha do cabeçalho")).toHaveValue("6");
    expect(campo("razao_122025.xlsx", "Coluna inicial")).toHaveValue("AB");
    const referencia = screen.getByRole("combobox", { name: "Copiar formato de" });
    expect(referencia).toHaveAccessibleDescription(
        "Copia a linha do cabeçalho, a coluna inicial, a coluna de valor e quais colunas são dinheiro, pelo nome delas. A coluna sem título só entra se as duas planilhas têm exatamente os mesmos títulos.",
    );
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Balancete, 10/2025");
    expect(referencia).toHaveAccessibleDescription(
        "Copia a linha do cabeçalho, a coluna inicial e quais colunas são dinheiro, pelo nome delas. A coluna sem título só entra se as duas planilhas têm exatamente os mesmos títulos. Essa base não tem coluna de valor.",
    );
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    await usuario.click(botao());
    await waitFor(() => expect(createBases).toHaveBeenCalled());
    expect(enviado()[0]).toMatchObject({ reference_base_id: "1", header_linha_inicial: "6", header_coluna_inicial: "28" });
});

it("com subtipo, só servem de referência as do mesmo subtipo", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    await escolher(usuario, "razao_122025.xlsx", "Subtipo", "Razão");
    expect(screen.getByRole("combobox", { name: "Copiar formato de" })).toHaveTextContent("Razão 223, 11/2025");
    await escolher(usuario, "razao_122025.xlsx", "Subtipo", "Balancete");
    expect(screen.getByRole("combobox", { name: "Copiar formato de" })).toHaveTextContent("Nenhuma base");
    await usuario.click(botao());
    await waitFor(() => expect(createBases).toHaveBeenCalled());
    expect(enviado()[0]).toMatchObject({ subtype: "Balancete", reference_base_id: "" });
});

it.each([
    ["Nenhuma base", (usuario: Usuario) => escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Nenhuma base")],
    ["outro subtipo", (usuario: Usuario) => escolher(usuario, "razao_122025.xlsx", "Subtipo", "Balancete")],
    ["o outro lado", (usuario: Usuario) => usuario.click(botao("Passar para Fiscal"))],
])("com %s, a linha e a coluna que vieram da referência voltam a ser as de antes", async (_, tirarReferencia) => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    const cabecalho = () => ["Linha do cabeçalho", "Coluna inicial"].map((c) => (campo("razao_122025.xlsx", c) as HTMLInputElement).value);
    await usuario.type(campo("razao_122025.xlsx", "Linha do cabeçalho"), "2");
    // Trocar de referência não guarda como "de antes" o que a primeira pôs.
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Balancete, 10/2025");
    expect(cabecalho()).toEqual(["3", "B"]);
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    expect(cabecalho()).toEqual(["6", "AB"]);
    await tirarReferencia(usuario);
    expect(screen.getByRole("combobox", { name: "Copiar formato de" })).toHaveTextContent("Nenhuma base");
    expect(cabecalho()).toEqual(["12", "A"]);
});

it("o que a pessoa escreveu por cima da referência fica quando ela sai", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    const [linha, coluna] = ["Linha do cabeçalho", "Coluna inicial"].map((c) => campo("razao_122025.xlsx", c));
    await usuario.type(linha, "0");
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Nenhuma base");
    expect(linha).toHaveValue("60");
    expect(coluna).toHaveValue("A");
    // E é o que volta depois de outra referência.
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Balancete, 10/2025");
    expect(linha).toHaveValue("3");
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Nenhuma base");
    expect(linha).toHaveValue("60");
});

it("a base de referência excluída em outra janela não vai em silêncio", async () => {
    const { usuario, cache } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    await abrirOpcoes(usuario, "razao_122025.xlsx"); // fecha
    servidor.bases = [LIVRO_11];
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await usuario.click(botao());
    expect(createBases).not.toHaveBeenCalled();
    const referencia = screen.getByRole("combobox", { name: "Copiar formato de" });
    expect(referencia).toHaveFocus();
    expect(referencia).toHaveAccessibleDescription(expect.stringContaining("A base escolhida não existe mais."));
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Nenhuma base");
    await usuario.click(botao());
    await waitFor(() => expect(createBases).toHaveBeenCalled());
});

it.each([
    ["C", "3"],
    ["aa", "27"],
    ["XFD", "16384"],
    ["", "1"],
])("coluna inicial %j envia %s", async (letra, numero) => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    const coluna = campo("razao_122025.xlsx", "Coluna inicial");
    await usuario.clear(coluna);
    if (letra) await usuario.type(coluna, letra);
    await usuario.click(botao());
    await waitFor(() => expect(enviado()[0].header_coluna_inicial).toBe(numero));
});

it.each([
    ["Coluna inicial", "XFE", "Diga a letra da coluna, de A a XFD."],
    ["Coluna inicial", "3", "Diga a letra da coluna, de A a XFD."],
    ["Linha do cabeçalho", "0", "Diga o número da linha, a partir de 1."],
    ["Linha do cabeçalho", "1,5", "Diga o número da linha, a partir de 1."],
    ["Linha do cabeçalho", "99999999999999999999", "Diga o número da linha, a partir de 1."],
])("%s %j não envia, e o erro abre mais opções", async (rotulo, valor, erro) => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    await usuario.clear(campo("razao_122025.xlsx", rotulo));
    await usuario.type(campo("razao_122025.xlsx", rotulo), valor);
    await abrirOpcoes(usuario, "razao_122025.xlsx"); // fecha
    expect(within(arquivo("razao_122025.xlsx")).queryByRole("textbox", { name: rotulo })).not.toBeInTheDocument();
    await usuario.click(botao());
    expect(createBases).not.toHaveBeenCalled();
    expect(campo("razao_122025.xlsx", rotulo)).toHaveFocus();
    expect(campo("razao_122025.xlsx", rotulo)).toBeInvalid();
    expect(campo("razao_122025.xlsx", rotulo)).toHaveAccessibleDescription(erro);
});

it.each([
    ["Subtipo", () => vi.mocked(fetchBaseSubtypes), "Não foi possível carregar os subtipos."],
    ["Copiar formato de", () => vi.mocked(fetchBases), "Não foi possível carregar as bases."],
])("%s que não carrega diz isso, e dá para tentar de novo", async (rotulo, servico, mensagem) => {
    servico().mockRejectedValue(recusa(500, "banco ocupado"));
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    expect(await screen.findByText(mensagem, {}, { timeout: 3000 })).toBeInTheDocument();
    servico().mockResolvedValue(resposta({ data: rotulo === "Subtipo" ? [{ id: 1, name: "Razão" }] : [RAZAO_11] }));
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.queryByText(mensagem)).not.toBeInTheDocument());
    await escolher(usuario, "razao_122025.xlsx", rotulo, rotulo === "Subtipo" ? "Razão" : "Razão 223, 11/2025");
});

// ---------------------------------------------------------------- mudar de lado e tirar

it("passar para o outro lado leva o que foi digitado, menos a referência do lado de antes", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("livro.xlsx"));
    await usuario.clear(campo("livro.xlsx", "Nome"));
    await usuario.type(campo("livro.xlsx", "Nome"), "Livro de Entradas");
    await usuario.type(campo("livro.xlsx", "Período"), "10/2025");
    await abrirOpcoes(usuario, "livro.xlsx");
    await escolher(usuario, "livro.xlsx", "Subtipo", "Razão");
    await escolher(usuario, "livro.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    await usuario.click(within(arquivo("livro.xlsx")).getByRole("button", { name: "Passar para Fiscal" }));
    expect(within(contabil()).queryByRole("group", { name: "livro.xlsx" })).not.toBeInTheDocument();
    const la = arquivo("livro.xlsx", fiscal());
    expect(within(la).getByRole("button", { name: "Passar para Contábil" })).toHaveFocus();
    expect(within(la).getByRole("combobox", { name: "Copiar formato de" })).toHaveTextContent("Nenhuma base");
    await usuario.click(botao());
    await waitFor(() => expect(createBases).toHaveBeenCalled());
    expect(enviado()[0]).toMatchObject({
        tipo: "FISCAL",
        nome: "Livro de Entradas",
        periodo: "10/2025",
        subtype: "Razão",
        reference_base_id: "",
        header_linha_inicial: "1",
        header_coluna_inicial: "1",
    });
});

it("quem corrige o lado recebe o período que o endereço pede para ele", async () => {
    const { usuario } = montar("?lado=FISCAL&periodo=12/2025");
    soltar(contabil(), planilha("livro.xlsx"), planilha("outro.xlsx"));
    await usuario.type(campo("outro.xlsx", "Período"), "10/2025");
    for (const nome of ["livro.xlsx", "outro.xlsx"]) {
        await usuario.click(within(arquivo(nome)).getByRole("button", { name: "Passar para Fiscal" }));
    }
    expect(campo("livro.xlsx", "Período")).toHaveValue("12/2025");
    expect(campo("outro.xlsx", "Período")).toHaveValue("10/2025");
    await usuario.click(within(arquivo("livro.xlsx")).getByRole("button", { name: "Passar para Contábil" }));
    expect(campo("livro.xlsx", "Período")).toHaveValue("12/2025"); // o que já estava à vista não some
});

it("tirar um arquivo leva o foco ao que ficou no lugar ou, se era o último, à área tracejada", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("a_122025.xlsx"), planilha("b_122025.xlsx"));
    await usuario.click(botao("Tirar a_122025.xlsx"));
    expect(screen.queryByRole("group", { name: "a_122025.xlsx" })).not.toBeInTheDocument();
    expect(arquivo("b_122025.xlsx")).toContainElement(document.activeElement as HTMLElement);
    await usuario.click(botao("Tirar b_122025.xlsx"));
    expect(area(contabil())).toHaveFocus();
    expect(screen.getByText("Falta escolher um arquivo.")).toBeInTheDocument();
});

it("clique duplo em tirar não leva junto o arquivo que sobe para o lugar", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("a_122025.xlsx"), planilha("b_122025.xlsx"));
    await usuario.click(botao("Tirar a_122025.xlsx"));
    fireEvent.click(botao("Tirar b_122025.xlsx"), { detail: 2 }); // o segundo do par, já sobre o outro
    expect(arquivo("b_122025.xlsx")).toBeInTheDocument();
});

// ---------------------------------------------------------------- o que não entra

it("PDF é recusado com o motivo, no lado em que foi solto, e os outros ficam", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"), planilha("Balancete.PDF"), planilha("foto.png"), planilha("balancete_122025.TXT"));
    const aviso = within(contabil()).getByRole("alert");
    expect(aviso).toHaveTextContent("Balancete.PDF: PDF não é aceito. Exporte o relatório em Excel ou TXT.");
    expect(aviso).toHaveTextContent("foto.png: formato não aceito. Use XLSX, XLSB, XLS, CSV ou TXT.");
    expect(within(fiscal()).queryByRole("alert")).not.toBeInTheDocument();
    expect(arquivo("razao_122025.xlsx")).toBeInTheDocument();
    expect(arquivo("balancete_122025.TXT")).toBeInTheDocument();
    // Fica até a pessoa dispensar, ou pôr outros ali.
    soltar(fiscal(), planilha("livro_122025.xlsx"));
    await usuario.type(campo("razao_122025.xlsx", "Nome"), "x");
    expect(within(contabil()).getByRole("alert")).toBeInTheDocument();
    await usuario.click(within(contabil()).getByRole("button", { name: "Dispensar aviso" }));
    expect(within(contabil()).queryByRole("alert")).not.toBeInTheDocument();
    expect(area(contabil())).toHaveFocus();
    soltar(contabil(), planilha("a.pdf"), planilha("b.pdf"));
    expect(within(contabil()).getByRole("alert")).toHaveTextContent("a.pdf e b.pdf: PDF não é aceito.");
    soltar(contabil(), planilha("outra_122025.csv"));
    expect(within(contabil()).queryByRole("alert")).not.toBeInTheDocument();
});

it("o mesmo arquivo entra uma vez em cada lado, e a tela diz", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"), planilha("razao_122025.xlsx"));
    expect(screen.getAllByRole("group", { name: "razao_122025.xlsx" })).toHaveLength(1);
    expect(within(contabil()).getByRole("alert")).toHaveTextContent("razao_122025.xlsx: já está aqui, e entra uma vez só.");
    soltar(contabil(), planilha("razao_122025.xlsx", 2)); // outra versão, e a primeira ainda se deixa ler
    await waitFor(() => expect(within(contabil()).getAllByRole("group", { name: "razao_122025.xlsx" })).toHaveLength(2));
    soltar(fiscal(), planilha("razao_122025.xlsx"));
    expect(within(fiscal()).queryByRole("alert")).not.toBeInTheDocument();
    // Passar para o lado em que ele já está também seria entrar duas vezes.
    await usuario.click(within(fiscal()).getByRole("button", { name: "Passar para Contábil" }));
    expect(within(fiscal()).getByRole("group", { name: "razao_122025.xlsx" })).toBeInTheDocument();
    expect(within(fiscal()).getByRole("alert")).toHaveTextContent("razao_122025.xlsx: já está em Contábil, e entra uma vez só.");
});

// ---------------------------------------------------------------- o envio

it("clique duplo envia uma vez, e durante o envio nada muda", async () => {
    let responder!: () => void;
    vi.mocked(createBases).mockReturnValue(new Promise((ok) => (responder = () => ok(resposta({ data: [] })))) as never);
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    soltar(fiscal(), planilha("livro_122025.xlsx"));
    await usuario.dblClick(botao("Importar 2 bases"));
    expect(createBases).toHaveBeenCalledTimes(1);
    const enviando = botao("Importando 2 bases");
    expect(enviando).toHaveFocus();
    await usuario.keyboard("{Enter}");
    await usuario.click(enviando);
    expect(createBases).toHaveBeenCalledTimes(1);
    expect(campo("razao_122025.xlsx", "Nome")).toBeDisabled();
    expect(botao("Tirar razao_122025.xlsx")).toBeDisabled();
    expect(area(fiscal())).toBeDisabled();
    expect(botao("Cancelar")).toHaveAttribute("aria-disabled", "true");
    await usuario.click(botao("Cancelar"));
    soltar(fiscal(), planilha("tarde_122025.xlsx"));
    expect(screen.queryByRole("group", { name: "tarde_122025.xlsx" })).not.toBeInTheDocument();
    expect(endereco()).toBe("/bases/new");
    await act(async () => responder());
    await waitFor(() => expect(endereco()).toBe("/bases"));
});

it("Enter duas vezes num campo envia uma vez", async () => {
    vi.mocked(createBases).mockReturnValue(new Promise(() => {}) as never);
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    const nome = campo("razao_122025.xlsx", "Nome");
    await usuario.click(nome);
    act(() => {
        for (let i = 0; i < 2; i++) fireEvent.submit((nome as HTMLInputElement).form!);
    });
    expect(createBases).toHaveBeenCalledTimes(1);
});

it("depois de importar vai para Bases e atualiza a lista, sem aviso rápido; voltar não traz os arquivos", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await waitFor(() => expect(fetchBases).toHaveBeenCalled());
    const antes = vi.mocked(fetchBases).mock.calls.length;
    await usuario.click(botao("Importar 1 base"));
    await waitFor(() => expect(endereco()).toBe("/bases"));
    await waitFor(() => expect(vi.mocked(fetchBases).mock.calls.length).toBeGreaterThan(antes));
    for (const aviso of Object.values(toast)) expect(aviso).not.toHaveBeenCalled();
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    expect(endereco()).toBe("/bases/new");
    expect(screen.getByText("Falta escolher um arquivo.")).toBeInTheDocument();
});

it.each([
    [recusa(500, "disco cheio"), "As bases não foram importadas: disco cheio"],
    [recusa(500), "As bases não foram importadas. O app encontrou um erro que não soube explicar. Tente de novo."],
    [new Error("Network Error"), "As bases não foram importadas. O app não respondeu. Veja se ele ainda está aberto e tente de novo."],
])("quando o envio falha, os arquivos ficam com tudo o que foi digitado", async (erro, mensagem) => {
    vi.mocked(createBases).mockRejectedValueOnce(erro);
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    soltar(fiscal(), planilha("livro_122025.xlsx"));
    await usuario.type(campo("razao_122025.xlsx", "Nome"), " da filial");
    await usuario.click(botao());
    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent(mensagem);
    expect(contabil()).not.toContainElement(aviso);
    expect(campo("razao_122025.xlsx", "Nome")).toHaveValue("razao_122025 da filial");
    expect(campo("razao_122025.xlsx", "Nome")).toBeEnabled();
    expect(botao("Importar 2 bases")).toHaveFocus();
    await usuario.click(botao("Importar 2 bases"));
    await waitFor(() => expect(endereco()).toBe("/bases"));
    expect(enviado(1).map((b) => b.nome)).toEqual(["razao_122025 da filial", "livro_122025"]);
});

it("a recusa que cita um arquivo aparece nele", async () => {
    vi.mocked(createBases).mockRejectedValueOnce(recusa(400, 'Campo "header_linha_inicial" inválido para o arquivo novo razao.xlsx.'));
    const { usuario } = montar("?periodo=12/2025");
    soltar(contabil(), planilha("razao.xlsx"), planilha("novo razao.xlsx"));
    await usuario.click(botao());
    const aviso = await within(contabil()).findByRole("alert");
    expect(arquivo("novo razao.xlsx")).toContainElement(aviso);
    expect(aviso).toHaveTextContent('Campo "header_linha_inicial" inválido para o arquivo novo razao.xlsx.');
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(arquivo("novo razao.xlsx")).toHaveFocus();
    await usuario.type(campo("novo razao.xlsx", "Nome"), "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("a referência excluída que só o servidor sabe: a recusa aparece no arquivo, e a lista de bases se refaz", async () => {
    const motivo = "A base escolhida para copiar o formato de razao_122025.xlsx não existe mais.";
    vi.mocked(createBases).mockRejectedValueOnce(recusa(400, motivo));
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    soltar(fiscal(), planilha("livro_122025.xlsx"));
    await abrirOpcoes(usuario, "razao_122025.xlsx");
    await escolher(usuario, "razao_122025.xlsx", "Copiar formato de", "Razão 223, 11/2025");
    servidor.bases = [BALANCETE, LIVRO_11];
    await usuario.click(botao());
    expect(await within(arquivo("razao_122025.xlsx")).findByRole("alert")).toHaveTextContent(motivo);
    expect(arquivo("razao_122025.xlsx")).toHaveFocus();
    const referencia = screen.getByRole("combobox", { name: "Copiar formato de" });
    await waitFor(() => expect(referencia).toHaveAccessibleDescription(expect.stringContaining("A base escolhida não existe mais.")));
    await usuario.click(referencia);
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Nenhuma base", "Balancete, 10/2025"]);
    await usuario.click(screen.getByRole("option", { name: "Balancete, 10/2025" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await usuario.click(botao("Importar 2 bases"));
    await waitFor(() => expect(endereco()).toBe("/bases"));
    expect(enviado(1)[0]).toMatchObject({ reference_base_id: "2" });
});

it("com dois arquivos do nome citado, a recusa fica junto do botão", async () => {
    vi.mocked(createBases).mockRejectedValueOnce(recusa(400, 'Campo "tipo" inválido para o arquivo razao.xlsx.'));
    const { usuario } = montar("?periodo=12/2025");
    soltar(contabil(), planilha("razao.xlsx"));
    soltar(fiscal(), planilha("razao.xlsx"));
    await usuario.click(botao());
    const aviso = await screen.findByRole("alert");
    expect(contabil()).not.toContainElement(aviso);
    expect(fiscal()).not.toContainElement(aviso);
    expect(aviso).toHaveTextContent("As bases não foram importadas");
});

const MUDOU = "O arquivo mudou ou saiu do lugar depois de solto aqui. Solte-o de novo: o que você preencheu fica.";
const NO_DISCO = ["mudou", "foi apagado"] as const;

/** Como o Chromium: no que mudou, qualquer pedaço falha; o apagado passa a ter tamanho 0, e só a leitura dele inteiro falha. */
function mexerNoDisco(solto: File, caso: (typeof NO_DISCO)[number]) {
    const pedaco = new Blob([]);
    solto.slice = () => pedaco;
    Object.defineProperty(solto, "size", { value: caso === "mudou" ? 1 : 0 });
    const falha = caso === "mudou" ? pedaco : solto;
    const leitura = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(function (this: FileReader, blob: Blob) {
        queueMicrotask(() => this.dispatchEvent(new ProgressEvent(blob === falha ? "error" : "load")));
    });
    onTestFinished(() => leitura.mockRestore());
}

it.each(NO_DISCO)("arquivo que %s no disco depois de solto: a tela diz qual, e soltá-lo de novo guarda o que foi preenchido", async (caso) => {
    vi.mocked(createBases).mockRejectedValueOnce(new Error("Network Error"));
    const solto = planilha("razao_122025.xlsx");
    const { usuario } = montar();
    soltar(contabil(), solto, planilha("outro_122025.xlsx"));
    soltar(fiscal(), planilha("razao_122025.xlsx"));
    const daqui = () => within(contabil()).getByRole("group", { name: "razao_122025.xlsx" });
    await usuario.type(within(daqui()).getByRole("textbox", { name: "Nome" }), " final");
    await usuario.type(within(daqui()).getByRole("textbox", { name: "Período" }), "{Backspace}4");
    await usuario.click(within(daqui()).getByRole("button", { name: "Mais opções" }));
    await usuario.type(within(daqui()).getByRole("textbox", { name: "Linha do cabeçalho" }), "7");
    mexerNoDisco(solto, caso);
    await usuario.click(botao());
    const aviso = await screen.findByRole("alert");
    expect(daqui()).toContainElement(aviso);
    expect(aviso).toHaveTextContent(MUDOU);

    const novo = planilha("razao_122025.xlsx"); // até com o mesmo tamanho e a mesma data
    soltar(contabil(), novo);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByText("3 arquivos prontos para importar.")).toBeInTheDocument();
    await usuario.click(botao());
    await waitFor(() => expect(createBases).toHaveBeenCalledTimes(2));
    expect(enviado(1)[0]).toMatchObject({ nome: "razao_122025 final", periodo: "12/2024", header_linha_inicial: "17" });
    expect(vi.mocked(createBases).mock.calls[1][0].getAll("arquivo")[0]).toBe(novo);
});

it("quem salva a planilha depois de soltar pode trocá-la antes de enviar, também pela escolha de arquivos", async () => {
    const abriu = vi.spyOn(HTMLInputElement.prototype, "click");
    onTestFinished(() => abriu.mockRestore());
    const { usuario } = montar();
    const solto = planilha("razao.xlsx");
    soltar(contabil(), solto);
    await usuario.type(campo("razao.xlsx", "Período"), "10/2025");
    mexerNoDisco(solto, "mudou");
    await usuario.click(area(contabil()));
    const novo = planilha("razao.xlsx", 2);
    await usuario.upload(abriu.mock.contexts[0] as HTMLInputElement, [novo, planilha("b_122025.xlsx")]);
    expect(await screen.findByRole("group", { name: "b_122025.xlsx" })).toBeInTheDocument();
    expect(campo("razao.xlsx", "Período")).toHaveValue("10/2025"); // um só, o mesmo
    // Agora ele se deixa ler: o mesmo de novo é repetido.
    soltar(contabil(), novo);
    expect(await within(contabil()).findByRole("alert")).toHaveTextContent("razao.xlsx: já está aqui, e entra uma vez só.");
    await usuario.click(botao());
    await waitFor(() => expect(createBases).toHaveBeenCalled());
    expect(vi.mocked(createBases).mock.calls[0][0].getAll("arquivo")[0]).toBe(novo);
});

it("quem envia enquanto a tela ainda confere os que chegaram envia todos, uma vez", async () => {
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    const lendo: Array<() => void> = [];
    const leitura = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(function (this: FileReader) {
        lendo.push(() => this.dispatchEvent(new ProgressEvent("load")));
    });
    onTestFinished(() => leitura.mockRestore());
    soltar(contabil(), planilha("razao_122025.xlsx"), planilha("b_122025.xlsx"));
    soltar(contabil(), planilha("razao_122025.xlsx"), planilha("c_122025.xlsx"));
    await usuario.dblClick(botao());
    const [daPrimeira, daSegunda] = lendo;
    await act(async () => daSegunda());
    expect(createBases).not.toHaveBeenCalled();
    await act(async () => daPrimeira());
    await waitFor(() => expect(createBases).toHaveBeenCalled());
    expect(enviado().map((e) => e.arquivo)).toEqual(["razao_122025.xlsx", "b_122025.xlsx", "c_122025.xlsx"]);
    expect(createBases).toHaveBeenCalledTimes(1);
});

it("quem já saiu da tela fica sabendo que o envio falhou, e não é levado a lugar nenhum", async () => {
    let falhar!: () => void;
    vi.mocked(createBases).mockReturnValue(new Promise((_, nao) => (falhar = () => nao(recusa(500, "disco cheio")))) as never);
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await usuario.click(botao());
    await usuario.click(screen.getByRole("link", { name: "Regras" }));
    expect(endereco()).toBe("/regras");
    await act(async () => falhar());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("A base não foi importada: disco cheio"));
    expect(endereco()).toBe("/regras");
});

it("quem já saiu da tela não é levado a Bases quando o envio termina", async () => {
    let terminar!: () => void;
    vi.mocked(createBases).mockReturnValue(new Promise((sim) => (terminar = () => sim({ data: {} } as never))) as never);
    const { usuario, cache } = montar();
    const refrescar = vi.spyOn(cache, "invalidateQueries");
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await usuario.click(botao());
    await usuario.click(screen.getByRole("link", { name: "Regras" }));
    await act(async () => terminar());
    await waitFor(() => expect(refrescar).toHaveBeenCalledWith({ queryKey: ["bases"] }));
    expect(endereco()).toBe("/regras");
});

it("Enter num campo envia, e o foco vai para o botão, porque o campo fica travado", async () => {
    vi.mocked(createBases).mockReturnValue(new Promise(() => {}) as never);
    const { usuario } = montar();
    soltar(contabil(), planilha("razao_122025.xlsx"));
    await usuario.type(campo("razao_122025.xlsx", "Nome"), "{Enter}");
    expect(botao("Importando 1 base")).toHaveFocus();
    expect(campo("razao_122025.xlsx", "Nome")).toBeDisabled();
});

// ---------------------------------------------------------------- cancelar

it("Cancelar volta para onde a pessoa estava", async () => {
    const { usuario } = montar("?lado=FISCAL&periodo=12/2025", ["/", "/conciliacoes/new?a=1"]);
    await usuario.click(botao("Cancelar"));
    expect(endereco()).toBe("/conciliacoes/new?a=1");
});

it("com o endereço aberto direto, Cancelar vai para Bases", async () => {
    const { usuario } = montar("", []);
    await usuario.click(botao("Cancelar"));
    expect(endereco()).toBe("/bases");
});
