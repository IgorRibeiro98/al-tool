import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { pegarArquivos } from "@/lib/arquivosPendentes";
import { deleteBase, fetchBases, getBase, ingestBase } from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import Bases from "./Bases";
import UmaBase from "./UmaBase";

vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() } }));

/** Uma base já lida. */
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
        rowCount: 1034,
        aviso: null,
        subtype: null,
        ingest_status: "DONE",
        ingest_in_progress: false,
        ingest_job: { id, base_id: id, status: "DONE" },
        created_at: "2026-12-23 12:00:00",
        ...campos,
    };
};
const RAZAO = base(1, "CONTABIL", "Razão 223", "12/2025");
const LIVRO = base(2, "FISCAL", "Livro de Entradas", "12/2025", { rowCount: 1024 });

const NAO_LIDA: Partial<Base> = { tabela_sqlite: null, rowCount: null, ingest_status: null, ingest_job: null };
const leitura = (status: JobStatus, erro?: string): Partial<Base> => ({
    ingest_status: status,
    ingest_in_progress: status === "PENDING" || status === "RUNNING",
    ingest_job: { id: 90, base_id: 1, status, erro },
});
const FALHOU = { ...NAO_LIDA, ...leitura("FAILED", "A planilha termina antes da linha 9.") };

/** As bases que o backend de mentira tem agora. */
let servidor: { bases: Base[] };
const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } });
const mudar = (id: number, campos: Partial<Base>) => {
    servidor.bases = servidor.bases.map((b) => (b.id === id ? { ...b, ...campos } : b));
};

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    pegarArquivos();
    servidor = { bases: [RAZAO, LIVRO] };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases, total: servidor.bases.length }));
    // Como o servidor: a base com dados só é lida de novo com a confirmação.
    vi.mocked(ingestBase).mockImplementation(async (id, pedido) => {
        const agora = servidor.bases.find((b) => b.id === id);
        if (!agora) throw recusa(404, { error: "Base not found" });
        if (agora.tabela_sqlite && !pedido?.reler) return resposta({ jobId: 1, status: "DONE" });
        mudar(id, leitura("PENDING"));
        return resposta({ jobId: 90, status: "PENDING" });
    });
    vi.mocked(deleteBase).mockImplementation(async (id) => {
        servidor.bases = servidor.bases.filter((b) => b.id !== id);
        return resposta({ success: true });
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

const desligarLeitura = () => localStorage.setItem("autoIngestEnabled", "false");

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

const cacheNovo = () => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
function montar(rota = "/bases", cache = cacheNovo(), detalhe?: ReactNode) {
    const tela = render(
        <QueryClientProvider client={cache}>
            <MemoryRouter initialEntries={["/antes", rota]}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="bases" element={<Bases />} />
                        {detalhe && <Route path="bases/:id" element={detalhe} />}
                        <Route path="*" element={<p>Outra tela</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { usuario: userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {}), cache, sair: tela.unmount };
}
type Usuario = ReturnType<typeof userEvent.setup>;

const tabela = () =>
    waitFor(() => {
        const achada = screen.getByRole("table", { name: "Bases" });
        expect(achada).toHaveAttribute("aria-busy", "false");
        return achada;
    });
async function abrir(rota?: string) {
    const tela = montar(rota);
    await tabela();
    return tela;
}
const periodos = () =>
    screen
        .getAllByRole("row")
        .slice(1)
        .map((l) => within(l).getAllByRole("cell")[1].textContent);
/** As células do período. */
const linha = (periodo: string) => {
    const daVez = screen.getAllByRole("row").find((l) => within(l).queryAllByRole("cell")[1]?.textContent === periodo);
    if (!daVez) throw new Error(`Nenhuma linha de "${periodo}": ${periodos().join(", ")}`);
    const [a, , b] = within(daVez).getAllByRole("cell");
    return { a, b };
};
const nome = (qual: string) => screen.getByRole("link", { name: qual });
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const abrirMenu = async (usuario: Usuario, qual: string) => {
    await usuario.click(await screen.findByRole("button", { name: `Mais ações de ${qual}` }));
    return screen.findAllByRole("menuitem");
};
const escolher = (usuario: Usuario, item: string) => usuario.click(screen.getByRole("menuitem", { name: item }));
const pedirReleitura = async (usuario: Usuario, qual: string) => {
    await abrirMenu(usuario, qual);
    await escolher(usuario, "Ler o arquivo de novo");
    return screen.findByRole("alertdialog");
};
const pedirExclusao = async (usuario: Usuario, qual: string) => {
    await abrirMenu(usuario, qual);
    await escolher(usuario, "Excluir base");
    return screen.findByRole("alertdialog");
};
const confirmar = async (usuario: Usuario) => {
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Excluir base" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
};

// ---------------------------------------------------------------- o T

it("uma linha por período, com a contábil à esquerda e a fiscal à direita", async () => {
    servidor.bases = [RAZAO, { ...LIVRO, subtype: "Entradas" }];
    await abrir();
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Contábil", "Período", "Fiscal"]);
    const { a, b } = linha("12/2025");
    expect(a).toHaveTextContent(/^Razão 2231\.034 linhas$/);
    expect(b).toHaveTextContent(/^Livro de Entradas1\.024 linhas, Entradas$/);
    expect(within(a).getByRole("link", { name: "Razão 223" })).toHaveAttribute("href", "/bases/1");
});

it("diz no singular o que é um, e não inventa número para a que não foi contada", async () => {
    servidor.bases = [{ ...RAZAO, rowCount: 1 }, { ...LIVRO, rowCount: null, subtype: "Entradas" }];
    await abrir();
    expect(linha("12/2025").a).toHaveTextContent(/1 linha$/);
    expect(linha("12/2025").b).toHaveTextContent(/^Livro de EntradasEntradas$/);
});

it("várias do mesmo lado ficam na mesma célula, por nome, cada uma com o seu estado e o seu menu", async () => {
    servidor.bases = [
        base(3, "CONTABIL", "Razão 224", "12/2025", { aviso: { severidade: "alerta", mensagem: "8 de 20 colunas estão sem nome." } }),
        RAZAO,
        base(4, "CONTABIL", "Impostos", "12/2025", leitura("RUNNING")),
    ];
    await abrir();
    const { a } = linha("12/2025");
    expect(within(a).getAllByRole("link").map((l) => l.textContent)).toEqual(["Impostos", "Razão 223", "Razão 224"]);
    expect(within(a).getAllByRole("button", { name: /^Mais ações/ }).map((m) => m.getAttribute("aria-label"))).toEqual([
        "Mais ações de Impostos",
        "Mais ações de Razão 223",
        "Mais ações de Razão 224",
    ]);
    expect(a).toHaveTextContent(/Impostos.*Lendo o arquivo.*Razão 223.*Razão 224.*8 de 20 colunas estão sem nome\.$/);
});

it("quem lê os nomes um a um também ouve o período", async () => {
    servidor.bases = [RAZAO, base(3, "CONTABIL", "Razão 223", "11/2025"), base(4, "CONTABIL", "Avulsa", " 1º tri 2025 ")];
    await abrir();
    expect(screen.getAllByRole("link", { name: "Razão 223" })[1]).toHaveAccessibleDescription("11/2025");
    expect(nome("Avulsa")).toHaveAccessibleDescription("1º tri 2025");
});

// ---------------------------------------------------------------- o lado que falta

it.each([
    ["fiscal", RAZAO, "FISCAL", "b"],
    ["contábil", LIVRO, "CONTABIL", "a"],
] as const)("mês sem a base %s tem o lugar para importar, por clique ou soltando o arquivo", async (qual, existe, tipo, lado) => {
    servidor.bases = [existe];
    const { usuario } = await abrir();
    const area = () => within(linha("12/2025")[lado]).getByRole("button", { name: `Importar base ${qual} de 12/2025` });
    await usuario.click(area());
    expect(endereco()).toBe(`/bases/new?lado=${tipo}&periodo=12/2025`);
    expect(pegarArquivos()).toBeNull();

    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    await tabela();
    const arquivo = new File(["x"], "livro.xlsx");
    const soltar = createEvent.drop(area(), { dataTransfer: { files: [arquivo], types: ["Files"] } });
    fireEvent(area(), soltar);
    expect(endereco()).toBe(`/bases/new?lado=${tipo}&periodo=12/2025`);
    expect(pegarArquivos()).toEqual({ lado: tipo, arquivos: [arquivo] });
});

it("período que não é mês e ano, ou sem período, não pede arquivo", async () => {
    servidor.bases = [RAZAO, LIVRO, base(3, "CONTABIL", "Trimestral", "1º tri 2025"), base(4, "FISCAL", "Solta", null)];
    await abrir();
    expect(periodos()).toEqual(["12/2025", "1º tri 2025", "Sem período"]);
    expect(linha("1º tri 2025").b).toBeEmptyDOMElement();
    expect(linha("Sem período").a).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: /^Importar/ })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- o estado de cada base

it("a base com aviso mostra a mensagem do mais grave", async () => {
    servidor.bases = [{ ...RAZAO, aviso: { severidade: "erro", mensagem: "Nenhuma linha importada." } }];
    await abrir();
    expect(linha("12/2025").a).toHaveTextContent("Nenhuma linha importada.");
});

it("lendo e na fila, sem percentual nem número de linhas de antes", async () => {
    servidor.bases = [{ ...RAZAO, ...leitura("RUNNING") }, { ...LIVRO, ...leitura("PENDING") }];
    await abrir();
    expect(linha("12/2025").a).toHaveTextContent(/^Razão 223Lendo o arquivo$/);
    expect(linha("12/2025").b).toHaveTextContent(/^Livro de EntradasNa fila para ler$/);
});

it("a leitura que falhou diz o motivo e oferece ler de novo", async () => {
    servidor.bases = [{ ...RAZAO, ...FALHOU }];
    const { usuario } = await abrir();
    const { a } = linha("12/2025");
    expect(a).toHaveTextContent("A leitura do arquivo falhou: A planilha termina antes da linha 9.");
    expect(ingestBase).not.toHaveBeenCalled();
    await usuario.click(within(a).getByRole("button", { name: "Ler o arquivo de novo Razão 223" }));
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, {}]]);
    await waitFor(() => expect(linha("12/2025").a).toHaveTextContent("Na fila para ler"));
});

it("a releitura que falhou diz que valem os dados de antes, com as linhas deles e o motivo", async () => {
    servidor.bases = [{ ...RAZAO, ...leitura("FAILED", "Arquivo não encontrado") }, { ...LIVRO, ...leitura("FAILED") }];
    await abrir();
    expect(linha("12/2025").a).toHaveTextContent(
        /^Razão 2231\.034 linhasA última leitura falhou\. Valem os dados de antes\. Motivo: Arquivo não encontrado$/,
    );
    expect(linha("12/2025").b).toHaveTextContent(/A última leitura falhou\. Valem os dados de antes\.$/);
});

it("o motivo comprido da releitura também aparece cortado, com o caminho para o resto", async () => {
    servidor.bases = [{ ...RAZAO, ...leitura("FAILED", "Detalhe da leitura. ".repeat(20)) }];
    const { usuario } = await abrir();
    await usuario.click(within(linha("12/2025").a).getByRole("button", { name: "Ver a mensagem inteira" }));
    expect(within(linha("12/2025").a).getByRole("button", { name: "Recolher a mensagem" })).toHaveAttribute("aria-expanded", "true");
});

it("se os dados de antes tinham aviso, ele continua valendo depois da releitura que falhou", async () => {
    servidor.bases = [{ ...RAZAO, ...leitura("FAILED"), aviso: { severidade: "erro", mensagem: "Nenhuma linha importada." } }];
    await abrir();
    expect(linha("12/2025").a).toHaveTextContent(/A última leitura falhou\. Valem os dados de antes\.Nenhuma linha importada\.$/);
});

it("um erro comprido aparece cortado, com o caminho para o resto", async () => {
    const erro = Array.from({ length: 9 }, (_, i) => `Detalhe ${i} da leitura.`).join("\n");
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA, ...leitura("FAILED", erro) }];
    const { usuario } = await abrir();
    const { a } = linha("12/2025");
    const abrirTudo = within(a).getByRole("button", { name: "Ver a mensagem inteira" });
    expect(abrirTudo).toHaveAttribute("aria-expanded", "false");
    await usuario.click(abrirTudo);
    expect(within(a).getByRole("button", { name: "Recolher a mensagem" })).toHaveAttribute("aria-expanded", "true");
    expect(within(a).getByText(/Detalhe 8/).textContent).toContain(erro);
});

// ---------------------------------------------------------------- leitura desligada e ligada

it("com a leitura automática desligada, a que não foi lida mostra Ler arquivo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    desligarLeitura();
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA }, LIVRO];
    const { usuario } = await abrir();
    const botao = within(linha("12/2025").a).getByRole("button", { name: "Ler arquivo Razão 223" });
    expect(ingestBase).not.toHaveBeenCalled();
    await usuario.dblClick(botao);
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, {}]]);
    await waitFor(() => expect(linha("12/2025").a).toHaveTextContent(/Na fila para ler$/));
    // O botão saiu da tela: quem usa o teclado continua na mesma base.
    expect(nome("Razão 223")).toHaveFocus();

    mudar(1, { ...leitura("DONE"), tabela_sqlite: "base_1_v1", rowCount: 283 });
    await passar(2500);
    expect(linha("12/2025").a).toHaveTextContent(/^Razão 223283 linhas$/);
});

it("o pedido de leitura que não passa é dito na linha, e dá para tentar de novo", async () => {
    desligarLeitura();
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA }];
    vi.mocked(ingestBase).mockRejectedValueOnce(new Error("Network Error"));
    const { usuario } = await abrir();
    const { a } = linha("12/2025");
    await usuario.click(within(a).getByRole("button", { name: /^Ler arquivo/ }));
    expect(await within(a).findByRole("alert")).toHaveTextContent("A leitura não começou. O app não respondeu. Veja se ele ainda está aberto e tente de novo.");
    await usuario.click(within(a).getByRole("button", { name: /^Ler arquivo/ }));
    await waitFor(() => expect(linha("12/2025").a).toHaveTextContent("Na fila para ler"));
    expect(within(a).queryByRole("alert")).not.toBeInTheDocument();
});

it("Ler arquivo numa lista velha não relê a base que outra janela já leu: a linha se atualiza, sem erro", async () => {
    desligarLeitura();
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA }];
    const { usuario } = await abrir();
    mudar(1, { ...leitura("DONE"), tabela_sqlite: "base_1_v1", rowCount: 283 });
    await usuario.click(within(linha("12/2025").a).getByRole("button", { name: /^Ler arquivo/ }));
    await waitFor(() => expect(linha("12/2025").a).toHaveTextContent(/^Razão 223283 linhas$/));
    // Sem `reler`: a pessoa não confirmou que perde as colunas.
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, {}]]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(nome("Razão 223")).toHaveFocus();
    // Agora, sim, dá para pedir de novo, e o app pergunta.
    await pedirReleitura(usuario, "Razão 223");
});

it("a recusa sai quando a base é lida por outro caminho", async () => {
    servidor.bases = [RAZAO];
    vi.mocked(ingestBase).mockRejectedValueOnce(recusa(500, { error: "banco ocupado" }));
    const { usuario, cache } = await abrir();
    await pedirReleitura(usuario, "Razão 223");
    await usuario.click(screen.getByRole("button", { name: "Ler de novo" }));
    expect(await within(linha("12/2025").a).findByRole("alert")).toHaveTextContent("A leitura não começou: banco ocupado");
    mudar(1, { rowCount: 283, ingest_job: { id: 91, base_id: 1, status: "DONE" } });
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await waitFor(() => expect(linha("12/2025").a).toHaveTextContent(/^Razão 223283 linhas$/));
});

it("com a leitura ligada, a que ainda não foi lida já aparece na fila, sem oferecer Ler arquivo", async () => {
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA }];
    vi.mocked(ingestBase).mockReturnValue(new Promise(() => {}));
    await abrir();
    expect(linha("12/2025").a).toHaveTextContent(/^Razão 223Na fila para ler$/);
    expect(screen.queryByRole("button", { name: /^Ler/ })).not.toBeInTheDocument();
});

it("a que a leitura automática não pega mostra Ler arquivo mesmo com ela ligada", async () => {
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA, conversion_status: "PENDING" }];
    await abrir();
    expect(ingestBase).not.toHaveBeenCalled();
    expect(within(linha("12/2025").a).getByRole("button", { name: /^Ler arquivo/ })).toBeInTheDocument();
});

// ---------------------------------------------------------------- menu

it("o menu abre a base, lê de novo e exclui", async () => {
    const { usuario } = await abrir();
    const itens = await abrirMenu(usuario, "Razão 223");
    expect(itens.map((i) => i.textContent)).toEqual(["Abrir", "Ler o arquivo de novo", "Excluir base"]);
    expect(screen.getByRole("separator")).toBeInTheDocument();
    await escolher(usuario, "Ler o arquivo de novo");
    await usuario.click(await screen.findByRole("button", { name: "Manter como está" }));

    await abrirMenu(usuario, "Livro de Entradas");
    await escolher(usuario, "Abrir");
    expect(endereco()).toBe("/bases/2");
});

it.each(["PENDING", "RUNNING"] as const)("enquanto a leitura está %s, só dá para abrir", async (status) => {
    servidor.bases = [{ ...RAZAO, ...leitura(status) }];
    const { usuario } = await abrir();
    const itens = await abrirMenu(usuario, "Razão 223");
    expect(itens.map((i) => i.getAttribute("aria-disabled"))).toEqual([null, "true", "true"]);
});

it("no menu da que nunca foi lida, o item também é Ler arquivo", async () => {
    desligarLeitura();
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA }];
    const { usuario } = await abrir();
    expect((await abrirMenu(usuario, "Razão 223")).map((i) => i.textContent)).toEqual(["Abrir", "Ler arquivo", "Excluir base"]);
});

// ---------------------------------------------------------------- ler de novo

it.each([
    ["lida", RAZAO],
    ["com a última releitura falhada", { ...RAZAO, ...leitura("FAILED", "x") }],
])("ler de novo a base %s pergunta antes, porque o que foi criado nela se perde", async (_, base) => {
    servidor.bases = [base, LIVRO];
    const { usuario } = await abrir();
    const dialogo = await pedirReleitura(usuario, "Razão 223");
    expect(dialogo).toHaveAccessibleName("Ler Razão 223 de novo?");
    expect(dialogo).toHaveTextContent(
        "As colunas que você criou e as marcas de dinheiro desta base serão perdidas. A coluna de valor continua. " +
            "Conciliações já feitas não mudam.",
    );
    expect(within(dialogo).getByRole("button", { name: "Manter como está" })).toHaveFocus();
    await usuario.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(ingestBase).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Mais ações de Razão 223" })).toHaveFocus();

    await pedirReleitura(usuario, "Razão 223");
    await usuario.dblClick(screen.getByRole("button", { name: "Ler de novo" }));
    await waitFor(() => expect(linha("12/2025").a).toHaveTextContent(/^Razão 223Na fila para ler$/));
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, { reler: true }]]);
    expect(screen.getByRole("button", { name: "Mais ações de Razão 223" })).toHaveFocus();
});

it("ler de novo a base que tem referência diz de quem voltam as marcas de dinheiro", async () => {
    servidor.bases = [{ ...RAZAO, reference_base_id: 3 }, base(3, "CONTABIL", "Modelo", "11/2025"), { ...LIVRO, reference_base_id: 99 }];
    const { usuario } = await abrir();
    const dialogo = await pedirReleitura(usuario, "Razão 223");
    expect(dialogo).toHaveTextContent(
        "As colunas que você criou nesta base serão perdidas, e as marcas de dinheiro voltam a ser as de Modelo, 11/2025. " +
            "A coluna de valor continua. Conciliações já feitas não mudam.",
    );
    await usuario.click(within(dialogo).getByRole("button", { name: "Manter como está" }));
    // A referência dela foi excluída: não há de onde voltarem.
    expect(await pedirReleitura(usuario, LIVRO.nome!)).toHaveTextContent("as marcas de dinheiro desta base serão perdidas");
});

it("a pergunta leva o período se o nome se repete", async () => {
    servidor.bases = [RAZAO, base(3, "CONTABIL", "Razão 223", "11/2025")];
    const { usuario } = await abrir();
    expect(await pedirReleitura(usuario, "Razão 223, 11/2025")).toHaveAccessibleName("Ler Razão 223, 11/2025 de novo?");
});

it("a base sem dados não tem o que perder: o menu manda ler direto", async () => {
    servidor.bases = [{ ...RAZAO, ...FALHOU }];
    const { usuario } = await abrir();
    await abrirMenu(usuario, "Razão 223");
    await escolher(usuario, "Ler o arquivo de novo");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, {}]]);
});

// ---------------------------------------------------------------- a que outra janela excluiu

const excluirEmOutraJanela = (id: number) => {
    servidor.bases = servidor.bases.filter((b) => b.id !== id);
};
const pelaLinha = (rotulo: RegExp) => (usuario: Usuario) => usuario.click(screen.getByRole("button", { name: rotulo }));
const peloMenu = (item: string) => async (usuario: Usuario) => {
    await abrirMenu(usuario, "Razão 223");
    await escolher(usuario, item);
};
const confirmando = async (usuario: Usuario) => {
    await pedirReleitura(usuario, "Razão 223");
    await usuario.click(screen.getByRole("button", { name: "Ler de novo" }));
};
const saiuComAviso = async () => {
    await waitFor(() => expect(screen.queryByRole("link", { name: "Razão 223" })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(vi.mocked(toast.info).mock.calls).toEqual([["Esta base não existe mais."]]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
};

it.each([
    ["Ler arquivo na linha", NAO_LIDA, pelaLinha(/^Ler arquivo/)],
    ["Ler arquivo no menu", NAO_LIDA, peloMenu("Ler arquivo")],
    ["Ler o arquivo de novo na linha", FALHOU, pelaLinha(/^Ler o arquivo de novo/)],
    ["Ler o arquivo de novo no menu", FALHOU, peloMenu("Ler o arquivo de novo")],
    ["Ler de novo, confirmado", {}, confirmando],
])("%s de uma base que não existe mais: ela sai, a tela avisa e o foco fica na vizinha", async (_, campos, pedir) => {
    desligarLeitura();
    const outra = base(3, "CONTABIL", "Razão 224", "11/2025");
    servidor.bases = [{ ...RAZAO, ...campos }, outra];
    const { usuario } = await abrir();
    excluirEmOutraJanela(1);
    await pedir(usuario);
    await saiuComAviso();
    await waitFor(() => expect(nome("Razão 224")).toHaveFocus());
    expect(ingestBase).toHaveBeenCalledTimes(1);
});

it.each([
    ["na linha", NAO_LIDA, pelaLinha(/^Ler arquivo/)],
    ["no diálogo", {}, confirmando],
])("se a que não existe mais era a única, pedida %s, o foco vai para Importar base", async (_, campos, pedir) => {
    desligarLeitura();
    servidor.bases = [{ ...RAZAO, ...campos }];
    const { usuario } = await abrir();
    excluirEmOutraJanela(1);
    await pedir(usuario);
    await saiuComAviso();
    await waitFor(() => expect(screen.getByRole("link", { name: "Importar base" })).toHaveFocus());
});

it("quem já foi para outro lugar enquanto o app respondia não perde o foco", async () => {
    desligarLeitura();
    servidor.bases = [{ ...RAZAO, ...NAO_LIDA }, LIVRO];
    const { usuario } = await abrir();
    excluirEmOutraJanela(1);
    let responder = () => {};
    vi.mocked(ingestBase).mockReturnValueOnce(new Promise((_, falhar) => (responder = () => falhar(recusa(404, {})))));
    await usuario.click(screen.getByRole("button", { name: /^Ler arquivo/ }));
    await usuario.click(screen.getByRole("searchbox", { name: "Filtrar por nome" }));
    responder();
    await saiuComAviso();
    expect(screen.getByRole("searchbox", { name: "Filtrar por nome" })).toHaveFocus();
});

it("confirmar a releitura de uma que já saiu da lista também avisa", async () => {
    servidor.bases = [RAZAO, LIVRO];
    const { usuario, cache } = await abrir();
    await pedirReleitura(usuario, "Razão 223");
    excluirEmOutraJanela(1);
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await usuario.click(screen.getByRole("button", { name: "Ler de novo" }));
    await saiuComAviso();
    await waitFor(() => expect(nome("Livro de Entradas")).toHaveFocus());
});

// ---------------------------------------------------------------- excluir

it("excluir diz o que vai junto, começa em Manter e espera a lista", async () => {
    const { usuario, cache } = await abrir();
    cache.setQueryData(["conciliacoes", "pendencias"], []);
    const dialogo = await pedirExclusao(usuario, "Razão 223");
    expect(dialogo).toHaveAccessibleName("Excluir Razão 223?");
    expect(dialogo).toHaveTextContent("Apaga a base e o arquivo guardado. Conciliações já feitas continuam abrindo.");
    expect(within(dialogo).getByRole("button", { name: "Manter" })).toHaveFocus();

    let chegar = () => {};
    vi.mocked(fetchBases).mockImplementationOnce(
        () => new Promise((ok) => (chegar = () => ok(resposta({ data: servidor.bases, total: servidor.bases.length })))),
    );
    await usuario.click(within(dialogo).getByRole("button", { name: "Excluir base" }));
    expect(vi.mocked(deleteBase).mock.calls).toEqual([[1]]);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    chegar();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Razão 223" })).not.toBeInTheDocument();
    expect(vi.mocked(toast.success).mock.calls).toEqual([["Base excluída"]]);
    // O mês que falta conciliar muda.
    expect(cache.getQueryState(["conciliacoes", "pendencias"])?.isInvalidated).toBe(true);
});

it("o que se perde é dito pelo nome que não deixa dúvida", async () => {
    vi.stubEnv("TZ", "America/Sao_Paulo");
    servidor.bases = [
        base(1, "CONTABIL", "Razão", "12/2025"),
        base(2, "CONTABIL", "Razão", "11/2025"),
        base(3, "CONTABIL", "Sozinha", "11/2025"),
        base(4, "CONTABIL", "Impostos", "10/2025"),
        base(5, "FISCAL", "Impostos", "10/2025"),
        base(6, "FISCAL", "Livro", null, { created_at: "2026-12-22 13:05:00" }),
        base(7, "FISCAL", "Livro", null, { created_at: "2026-12-24 13:05:00" }),
    ];
    const { usuario } = await abrir();
    const titulo = async (menu: string) => {
        const dialogo = await pedirExclusao(usuario, menu);
        const dito = document.getElementById(dialogo.getAttribute("aria-labelledby")!)!.textContent;
        await usuario.click(within(dialogo).getByRole("button", { name: "Manter" }));
        return dito;
    };
    expect(await titulo("Razão, 11/2025")).toBe("Excluir Razão, 11/2025?");
    expect(await titulo("Sozinha")).toBe("Excluir Sozinha?");
    expect(await titulo("Impostos, 10/2025, base fiscal")).toBe("Excluir Impostos, 10/2025, base fiscal?");
    const gemea = "Livro, sem período, base fiscal, importada em 22/12/2026";
    expect(await titulo(gemea)).toBe(`Excluir ${gemea}?`);
    // A data que distingue as duas também está na linha.
    expect(linha("Sem período").b).toHaveTextContent(/Importada em 24\/12\/2026.*Importada em 22\/12\/2026/);
    expect(linha("11/2025").a).not.toHaveTextContent("Importada");
    expect(deleteBase).not.toHaveBeenCalled();
});

it("depois de excluir, o foco vai para a base vizinha; sem nenhuma, para Importar base", async () => {
    servidor.bases = [RAZAO, LIVRO, base(3, "CONTABIL", "Razão 224", "11/2025")];
    const { usuario } = await abrir();
    await pedirExclusao(usuario, "Livro de Entradas");
    await confirmar(usuario);
    expect(nome("Razão 224")).toHaveFocus();
    await pedirExclusao(usuario, "Razão 224");
    await confirmar(usuario);
    expect(nome("Razão 223")).toHaveFocus();
    await pedirExclusao(usuario, "Razão 223");
    await confirmar(usuario);
    expect(await screen.findByRole("link", { name: "Importar base" })).toHaveFocus();
});

it("a exclusão que falha fica no diálogo, com o motivo", async () => {
    vi.mocked(deleteBase).mockRejectedValueOnce(recusa(500, { error: "banco ocupado" }));
    const { usuario } = await abrir();
    const dialogo = await pedirExclusao(usuario, "Razão 223");
    await usuario.click(within(dialogo).getByRole("button", { name: "Excluir base" }));
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("Não foi possível excluir: banco ocupado");
    await usuario.click(within(dialogo).getByRole("button", { name: "Manter" }));
    // Aberto de novo, para outra base, o erro de antes não vem junto.
    expect(within(await pedirExclusao(usuario, "Livro de Entradas")).queryByRole("alert")).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- filtro

const filtro = () => screen.getByRole("searchbox", { name: "Filtrar por nome" });

it("o filtro fica no endereço sem encher o histórico, e volta com a pessoa", async () => {
    servidor.bases = [RAZAO, LIVRO, base(3, "CONTABIL", "Impostos", "11/2025")];
    const { usuario } = await abrir();
    await usuario.type(filtro(), "RAZAO");
    expect(endereco()).toBe("/bases?nome=RAZAO");
    expect(periodos()).toEqual(["12/2025"]);
    // O livro existe: o lado fica em branco, sem pedir o arquivo.
    expect(linha("12/2025").b).toBeEmptyDOMElement();

    await usuario.click(nome("Razão 223"));
    expect(endereco()).toBe("/bases/1");
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    await tabela();
    expect(filtro()).toHaveValue("RAZAO");
    expect(periodos()).toEqual(["12/2025"]);

    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    expect(endereco()).toBe("/antes");
});

it.each(["pelo nome", "pelo menu"])("o Voltar da base aberta %s traz a lista como estava", async (caminho) => {
    servidor.bases = [{ ...RAZAO, ...FALHOU }, LIVRO];
    vi.mocked(getBase).mockResolvedValue(resposta(servidor.bases[0]));
    const { usuario } = montar("/bases?nome=razao", cacheNovo(), <UmaBase />);
    await tabela();
    if (caminho === "pelo nome") await usuario.click(nome("Razão 223"));
    else {
        await abrirMenu(usuario, "Razão 223");
        await escolher(usuario, "Abrir");
    }
    expect(endereco()).toBe("/bases/1");
    await usuario.click(await screen.findByRole("button", { name: "Voltar" }));
    expect(endereco()).toBe("/bases?nome=razao");
});

it("nada com esse nome: a tela diz, e dá para limpar", async () => {
    const { usuario } = await abrir("/bases?nome=nada%20disso");
    expect(screen.getByText("Nenhuma base com “nada disso” no nome.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Limpar filtro" }));
    expect(endereco()).toBe("/bases");
    expect(filtro()).toHaveFocus();
    expect(filtro()).toHaveValue("");
    expect(periodos()).toEqual(["12/2025"]);
});

// ---------------------------------------------------------------- vazia, carregando e falha

it("sem base nenhuma, o T vazio com o lugar dos dois arquivos", async () => {
    servidor.bases = [];
    const { usuario } = montar();
    await usuario.click(await screen.findByRole("button", { name: /^Solte o arquivo fiscal/ }));
    expect(endereco()).toBe("/bases/new?lado=FISCAL");
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    expect(await screen.findByRole("button", { name: /^Solte o arquivo contábil/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Bases" })).toBeInTheDocument();
    expect(screen.queryByText(/Depois disso/)).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
});

it("quem volta de importar a primeira não vê a tela vazia de antes", async () => {
    const cache = cacheNovo();
    cache.setQueryData(["bases"], []);
    montar("/bases", cache);
    expect(screen.queryByRole("button", { name: /^Solte/ })).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Bases" })).toHaveAttribute("aria-busy", "true");
    await tabela();
    expect(nome("Razão 223")).toBeInTheDocument();
});

it("se a lista não abre, a tela diz por quê e deixa tentar de novo", async () => {
    vi.mocked(fetchBases).mockRejectedValue(recusa(500, { error: "banco fechado" }));
    const { usuario } = montar();
    expect(await screen.findByRole("heading", { name: "Não foi possível abrir a lista" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("O app respondeu: banco fechado");
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases }));
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await tabela();
    expect(nome("Razão 223")).toBeInTheDocument();
});

it("se só a atualização falha, a lista continua na tela", async () => {
    const { usuario, cache } = await abrir();
    vi.mocked(fetchBases).mockRejectedValue(recusa(500, { error: "banco fechado" }));
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    expect(await screen.findByText("Não foi possível atualizar a lista.")).toBeInTheDocument();
    expect(nome("Razão 223")).toBeInTheDocument();
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases }));
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.queryByText("Não foi possível atualizar a lista.")).not.toBeInTheDocument());
});

it("as linhas ficam no lugar enquanto a lista se atualiza", async () => {
    const { cache } = await abrir();
    vi.mocked(fetchBases).mockReturnValue(new Promise(() => {}));
    act(() => void cache.invalidateQueries({ queryKey: ["bases"] }));
    expect(screen.getByRole("table", { name: "Bases" })).toHaveAttribute("aria-busy", "false");
    expect(nome("Razão 223")).toBeInTheDocument();
});

it("arquivo solto fora da área não abre no lugar do app", async () => {
    await abrir();
    const fora = createEvent.drop(document.body, { dataTransfer: { files: [], types: ["Files"] } });
    fireEvent(document.body, fora);
    expect(fora.defaultPrevented).toBe(true);
});
