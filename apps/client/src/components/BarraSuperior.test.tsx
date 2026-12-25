import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "next-themes";
import { lazy, type ReactNode } from "react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import { fetchBases } from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import { maintenanceCleanup, maintenanceCleanupStorage } from "@/services/maintenanceService";
import { NaBarra } from "./BarraSuperior";
import { Layout } from "./Layout";

vi.mock("@/services/baseService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");

const resposta = (data: unknown) => ({ data }) as never;

beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockResolvedValue(resposta({ data: [], total: 0 }));
    vi.mocked(maintenanceCleanup).mockResolvedValue(resposta({}));
    vi.mocked(maintenanceCleanupStorage).mockResolvedValue(resposta({}));
});

const Endereco = () => <output>{useLocation().pathname}</output>;

/** O app aberto em `rota`, com `paginas` no lugar das telas. */
function abrir(rota = "/", paginas: ReactNode = <Route path="*" element={<Endereco />} />) {
    render(
        <ThemeProvider attribute="class" defaultTheme="system">
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })}>
                <Toaster />
                <MemoryRouter initialEntries={[rota]}>
                    <Routes>
                        <Route element={<Layout />}>{paginas}</Route>
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>
        </ThemeProvider>,
    );
    return userEvent.setup();
}

const barra = () => screen.getByRole("banner");
const preferencias = () => screen.getByRole("button", { name: "Preferências" });

async function abrirPreferencias(...args: Parameters<typeof abrir>) {
    const usuario = abrir(...args);
    await usuario.click(preferencias());
    return { usuario, menu: await screen.findByRole("menu", { name: "Preferências" }) };
}

it("a barra leva às quatro áreas", () => {
    abrir();
    const links = within(barra()).getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["Conciliações", "/"],
        ["Bases", "/bases"],
        ["Atribuições", "/atribuicoes"],
        ["Regras", "/regras"],
    ]);
    expect(within(barra()).getByRole("img", { name: "Rivaleon Labs" })).toBeInTheDocument();
});

it.each([
    ["/", "Conciliações"],
    ["/conciliacoes/3", "Conciliações"],
    ["/conciliacoes/new", "Conciliações"],
    ["/bases", "Bases"],
    ["/bases/new", "Bases"],
    ["/atribuicoes/2", "Atribuições"],
    ["/regras", "Regras"],
    ["/regras/estorno/1", "Regras"],
    ["/configs/estorno", "Regras"],
])("em %s, o item atual é %s", (rota, nome) => {
    abrir(rota);
    expect(within(barra()).getAllByRole("link", { current: "page" }).map((a) => a.textContent)).toEqual([nome]);
});

it("ao trocar de página, a nova começa do topo", async () => {
    const usuario = abrir();
    const pagina = screen.getByRole("main");
    pagina.scrollTop = 300;
    await usuario.click(screen.getByRole("link", { name: "Bases" }));
    expect(within(pagina).getByRole("status")).toHaveTextContent("/bases");
    expect(pagina.scrollTop).toBe(0);
});

it("o foco começa na página, para o teclado rolar, e o Tab segue para o primeiro controle dela", async () => {
    const pagina = (nome: string) => <button>{nome}</button>;
    const usuario = abrir(
        "/",
        <>
            <Route index element={pagina("Nova conciliação")} />
            <Route path="bases" element={pagina("Importar base")} />
        </>,
    );
    const main = screen.getByRole("main");
    expect(main).toHaveFocus();

    await usuario.click(screen.getByRole("link", { name: "Bases" }));
    expect(main).toHaveFocus();
    await usuario.tab();
    expect(screen.getByRole("button", { name: "Importar base" })).toHaveFocus();

    screen.getByRole("link", { name: "Conciliações" }).focus();
    await usuario.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Nova conciliação" })).toBeInTheDocument();
    expect(main).toHaveFocus();
});

it("o foco vai para a página também quando se chega por um link de outra e o código ainda está carregando", async () => {
    let carregar!: () => void;
    const Bases = lazy(async () => {
        await new Promise<void>((ok) => (carregar = ok));
        return { default: () => <h1>Bases</h1> };
    });
    const usuario = abrir(
        "/",
        <>
            <Route index element={<Link to="/bases">Importar a primeira base</Link>} />
            <Route path="bases" element={<Bases />} />
        </>,
    );
    await usuario.click(screen.getByRole("link", { name: "Importar a primeira base" }));
    await act(async () => carregar());
    expect(await screen.findByRole("heading", { name: "Bases" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveFocus();
});

it("se a página já pôs o foco em um campo dela, ele fica lá", async () => {
    const usuario = abrir(
        "/",
        <>
            <Route index element={<p>Conciliações</p>} />
            <Route path="bases" element={<input aria-label="Filtrar por nome" autoFocus />} />
        </>,
    );
    await usuario.click(screen.getByRole("link", { name: "Bases" }));
    expect(screen.getByRole("textbox", { name: "Filtrar por nome" })).toHaveFocus();
});

it("NaBarra põe a busca da página na barra, também ao trocar de página, e não deixa nada para trás", async () => {
    const comBusca = (nome: string) => (
        <NaBarra>
            <input aria-label={nome} />
        </NaBarra>
    );
    const usuario = abrir(
        "/",
        <>
            <Route index element={comBusca("Buscar nota")} />
            <Route path="bases" element={comBusca("Buscar base")} />
            <Route path="regras" element={<p>Sem busca</p>} />
        </>,
    );
    expect(within(barra()).getByRole("textbox", { name: "Buscar nota" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).queryByRole("textbox")).not.toBeInTheDocument();

    await usuario.click(screen.getByRole("link", { name: "Bases" }));
    expect(within(barra()).getAllByRole("textbox").map((c) => c.getAttribute("aria-label"))).toEqual(["Buscar base"]);

    await usuario.click(screen.getByRole("link", { name: "Regras" }));
    expect(screen.getByText("Sem busca")).toBeInTheDocument();
    expect(within(barra()).queryByRole("textbox")).not.toBeInTheDocument();
});

it("o tema tem três opções e muda na hora", async () => {
    const { usuario, menu } = await abrirPreferencias();
    const temas = within(menu).getByRole("group", { name: "Tema" });
    expect(within(temas).getAllByRole("menuitemradio").map((o) => o.textContent)).toEqual(["Claro", "Escuro", "Do sistema"]);
    expect(within(temas).getByRole("menuitemradio", { checked: true })).toHaveTextContent("Do sistema");
    await usuario.click(within(temas).getByRole("menuitemradio", { name: "Escuro" }));
    expect(document.documentElement).toHaveClass("dark");
});

it("a leitura automática vem ligada, e mudar não fecha o menu", async () => {
    const { usuario, menu } = await abrirPreferencias();
    const opcao = within(menu).getByRole("menuitemcheckbox", { name: "Ler arquivos assim que chegam" });
    expect(opcao).toBeChecked();
    await usuario.click(opcao);
    expect(opcao).toBeInTheDocument();
    expect(opcao).not.toBeChecked();
    expect(localStorage.getItem("autoIngestEnabled")).toBe("false");
});

it("a leitura automática fica igual em todos os componentes que a usam", () => {
    const um = renderHook(useLeituraAutomatica);
    const outro = renderHook(useLeituraAutomatica);
    expect(outro.result.current[0]).toBe(true);
    act(() => um.result.current[1](false));
    expect(um.result.current[0]).toBe(false);
    expect(outro.result.current[0]).toBe(false);
    expect(renderHook(useLeituraAutomatica).result.current[0]).toBe(false);
    act(() => outro.result.current[1](true));
    expect(um.result.current[0]).toBe(true);
});

it("a validade da licença aparece quando existe", async () => {
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: "2027-12-23T12:00:00.000Z" }));
    const { menu } = await abrirPreferencias();
    expect(await within(menu).findByText("Licença ativa até 23/12/2027")).toBeInTheDocument();
});

it.each([
    ["sem data", { status: "active", expiresAt: null }],
    ["vencida", { status: "expired", expiresAt: "2025-12-23T12:00:00.000Z" }],
])("a linha da licença não aparece: %s", async (_, licenca) => {
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta(licenca));
    const { menu } = await abrirPreferencias();
    await waitFor(() => expect(fetchLicenseStatus).toHaveBeenCalled());
    await act(async () => {});
    expect(within(menu).queryByText(/Licença/)).not.toBeInTheDocument();
});

/** Uma lista qualquer das telas, para ver se ela é buscada de novo. */
function rotasComLista() {
    const buscar = vi.fn(async () => []);
    const Lista = () => {
        useQuery({ queryKey: ["conciliacoes"], queryFn: buscar });
        return <Endereco />;
    };
    return { buscar, rotas: <Route path="*" element={<Lista />} /> };
}

it('"Apagar bases e conciliações" exige digitar APAGAR, apaga uma vez e atualiza as listas', async () => {
    const { buscar, rotas } = rotasComLista();
    const { usuario, menu } = await abrirPreferencias("/", rotas);
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar bases e conciliações" }));

    const dialogo = await screen.findByRole("alertdialog", { name: "Apagar bases e conciliações?" });
    expect(dialogo).toHaveTextContent(
        "Apaga bases, conciliações, atribuições e arquivos. Regras, chaves e subtipos continuam.",
    );
    const confirmar = within(dialogo).getByRole("button", { name: "Apagar bases e conciliações" });
    expect(confirmar).toBeDisabled();
    await usuario.type(within(dialogo).getByRole("textbox", { name: "Digite APAGAR para confirmar" }), "APAGAR");
    expect(buscar).toHaveBeenCalledTimes(1);
    await usuario.dblClick(confirmar);

    expect(await screen.findByText("Bases e conciliações apagadas")).toBeInTheDocument();
    expect(maintenanceCleanup).toHaveBeenCalledTimes(1);
    expect(maintenanceCleanupStorage).not.toHaveBeenCalled();
    await waitFor(() => expect(buscar).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(preferencias()).toHaveFocus());
});

it('"Apagar só os arquivos" confirma, apaga só os arquivos e atualiza as listas', async () => {
    const { buscar, rotas } = rotasComLista();
    const { usuario, menu } = await abrirPreferencias("/bases/3", rotas);
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar só os arquivos" }));

    const dialogo = await screen.findByRole("alertdialog", { name: "Apagar só os arquivos?" });
    expect(dialogo).toHaveTextContent(
        "Apaga as planilhas originais guardadas e os ZIPs. Bases e resultados continuam. " +
            "Para ler uma base de novo, será preciso importá-la outra vez.",
    );
    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar só os arquivos" }));

    expect(await screen.findByText("Arquivos apagados")).toBeInTheDocument();
    expect(maintenanceCleanupStorage).toHaveBeenCalledTimes(1);
    expect(maintenanceCleanup).not.toHaveBeenCalled();
    await waitFor(() => expect(buscar).toHaveBeenCalledTimes(2));
    expect(within(screen.getByRole("main")).getByRole("status")).toHaveTextContent("/bases/3");
});

it("se a limpeza falhar, o diálogo continua aberto e diz o motivo até a próxima tentativa", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(maintenanceCleanupStorage).mockRejectedValueOnce({ response: { data: { error: "disco cheio" } } });
    const { usuario, menu } = await abrirPreferencias();
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar só os arquivos" }));
    const dialogo = await screen.findByRole("alertdialog");
    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar só os arquivos" }));
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("Não foi possível apagar: disco cheio");

    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar só os arquivos" }));
    expect(await screen.findByText("Arquivos apagados")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("depois de apagar tudo, o que foi apagado não é buscado de novo", async () => {
    // Enquanto o código da lista carrega, a página de antes continua montada, só escondida.
    const Lista = lazy(() => new Promise<never>(() => {}));
    const buscarConciliacao = vi.fn(async () => ({ id: 3 }));
    const Conciliacao = () => {
        useQuery({ queryKey: ["conciliacoes", 3], queryFn: buscarConciliacao });
        return <h1>Conciliação 3</h1>;
    };
    const { usuario, menu } = await abrirPreferencias(
        "/conciliacoes/3",
        <>
            <Route path="conciliacoes/3" element={<Conciliacao />} />
            <Route index element={<Lista />} />
        </>,
    );
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar bases e conciliações" }));
    await usuario.type(await screen.findByRole("textbox"), "APAGAR");
    await usuario.click(screen.getByRole("button", { name: "Apagar bases e conciliações" }));
    await screen.findByText("Bases e conciliações apagadas");
    expect(await screen.findByRole("status", { name: "Carregando página" })).toBeInTheDocument();
    expect(buscarConciliacao).toHaveBeenCalledTimes(1);
});

it("arquivo que não pôde ser apagado não conta como sucesso, e dá para tentar de novo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(maintenanceCleanupStorage).mockResolvedValueOnce(resposta({ deletedUploads: 4, failedFiles: 3 }));
    const { buscar, rotas } = rotasComLista();
    const { usuario, menu } = await abrirPreferencias("/", rotas);
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar só os arquivos" }));
    const dialogo = await screen.findByRole("alertdialog");
    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar só os arquivos" }));

    expect(await within(dialogo).findByRole("alert")).toHaveTextContent(
        "Não foi possível apagar 3 arquivos. Se estiverem abertos em outro programa, feche e tente de novo.",
    );
    expect(screen.queryByText("Arquivos apagados")).not.toBeInTheDocument();
    await waitFor(() => expect(buscar).toHaveBeenCalledTimes(2));

    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar só os arquivos" }));
    expect(await screen.findByText("Arquivos apagados")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("se tudo foi apagado menos um arquivo, o diálogo diz as duas coisas e continua com o foco", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(maintenanceCleanup).mockResolvedValueOnce(resposta({ deletedBases: 2, failedFiles: 1 }));
    const { usuario, menu } = await abrirPreferencias("/conciliacoes/3");
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar bases e conciliações" }));
    await usuario.type(await screen.findByRole("textbox"), "APAGAR");
    const dialogo = screen.getByRole("alertdialog");
    const focarPagina = vi.spyOn(document.querySelector("main")!, "focus");
    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar bases e conciliações" }));

    expect(await within(dialogo).findByRole("alert")).toHaveTextContent(
        "As bases, conciliações e atribuições foram apagadas, mas não foi possível apagar 1 arquivo. " +
            "Se estiver aberto em outro programa, feche e tente de novo.",
    );
    expect(screen.queryByText("Bases e conciliações apagadas")).not.toBeInTheDocument();
    // A conciliação aberta não existe mais: a página troca por baixo, sem tirar o foco do diálogo.
    expect(await screen.findByText("/")).toBeInTheDocument();
    expect(within(dialogo).getByRole("button", { name: "Manter" })).toHaveFocus();
    expect(focarPagina).not.toHaveBeenCalled();

    await usuario.click(within(dialogo).getByRole("button", { name: "Apagar bases e conciliações" }));
    expect(await screen.findByText("Bases e conciliações apagadas")).toBeInTheDocument();
    expect(maintenanceCleanup).toHaveBeenCalledTimes(2);
});

it.each([
    ["/conciliacoes/3", "/"],
    ["/bases/7", "/bases"],
    ["/atribuicoes/2", "/atribuicoes"],
    ["/configs/estorno/1", "/configs/estorno/1"], // as regras continuam
    ["/bases/new", "/bases/new"],
])("depois de apagar tudo em %s, a página é %s", async (rota, destino) => {
    const { usuario, menu } = await abrirPreferencias(rota);
    await usuario.click(within(menu).getByRole("menuitem", { name: "Apagar bases e conciliações" }));
    await usuario.type(await screen.findByRole("textbox"), "APAGAR");
    await usuario.click(screen.getByRole("button", { name: "Apagar bases e conciliações" }));
    await screen.findByText("Bases e conciliações apagadas");
    expect(within(screen.getByRole("main")).getByRole("status")).toHaveTextContent(destino);
});
