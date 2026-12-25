import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import type { NotasContadas } from "@/hooks/useNotas";
import { downloadFromResponse } from "@/lib/download";
import { fetchBases } from "@/services/baseService";
import { fetchAvisos } from "@/services/avisosService";
import {
    deleteConciliacao,
    downloadConciliacaoFile,
    exportConciliacao,
    fetchConciliacoes,
    fetchExportStatus,
    getConciliacao,
    type StatusDaExportacao,
} from "@/services/conciliacaoService";
import { fetchLicenseStatus } from "@/services/licenseService";
import { fetchNota, fetchNotas, type CampoDaNota, type Nota, type NotaDetalhe } from "@/services/notasService";
import { PainelExportar } from "./PainelExportar";
import Resultado from "./Resultado";

vi.mock("@/lib/download");
vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/conciliacaoService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("@/services/notasService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const MAIOR = "Encontrado com diferença, BASE A MAIOR";
const nota = (n: number, campos: Partial<Nota> = {}): Nota => ({
    id: `A${n}`,
    situacao: "dif",
    grupo: MAIOR,
    chave: "CHAVE_2",
    chaveValor: String(n),
    valorA: 100,
    valorB: 103,
    diferenca: -3,
    linhasA: 1,
    linhasB: 1,
    a: { nota: `N${n}` },
    b: { nf: `F${n}` },
    ...campos,
});

const campo = (tituloA: string | null, tituloB: string | null, a: unknown, b: unknown, igual: boolean | null = null, valor = false): CampoDaNota => ({
    tituloA,
    tituloB,
    a,
    b,
    igual,
    valor,
});
/** O detalhe de uma nota, com um campo que só ela tem: `Fornecedor da A1`. */
const detalhe = (n: Nota, campos: Partial<NotaDetalhe> = {}): NotaDetalhe => ({
    id: n.id,
    situacao: n.situacao,
    grupo: n.grupo,
    chave: n.chave,
    valorA: n.valorA,
    valorB: n.valorB,
    diferenca: n.diferenca,
    nomeDaChave: n.chave && "Nota Fiscal",
    totalA: n.linhasA,
    totalB: n.linhasB,
    campos: [
        campo("Nota Fiscal", "NF", "123", "000123", true),
        campo("Data", "Entrada", "10/10/2025", "12/10/2025", false),
        campo("Valor", "Total", n.valorA, n.valorB, false, true),
        campo("Fornecedor", null, `Fornecedor da ${n.id}`, null),
        campo(null, "CFOP", null, "1101"),
    ],
    linhasA: [],
    linhasB: [],
    ...campos,
});

const conciliacao = (campos: Partial<JobConciliacao> = {}): JobConciliacao => ({
    id: 3,
    nome: "Fornecedores 10/2025",
    status: "DONE",
    etapas: ["estorno", "cancelamento", "conciliacao"],
    config_conciliacao_id: 7,
    config_conciliacao_nome: "Razão x Entradas",
    config_estorno_id: 8,
    config_estorno_nome: "Estorno por documento",
    config_cancelamento_id: 9,
    config_cancelamento_nome: "Notas canceladas",
    config_mapeamento_id: 10,
    config_mapeamento_nome: "Entradas para Razão",
    created_at: "2026-12-23 12:00:00",
    updated_at: "2026-12-23 12:00:00",
    bases: {
        a: [
            { id: 1, nome: "Razão 223", periodo: "10/2025" },
            { id: 2, nome: "Razão 223", periodo: "11/2025" },
        ],
        b: [{ id: 3, nome: "Livro de Entradas", periodo: "10/2025" }],
    },
    ...campos,
});
const SO_ESTORNO: Partial<JobConciliacao> = {
    etapas: ["estorno"],
    config_conciliacao_id: null,
    config_cancelamento_id: null,
    config_mapeamento_id: null,
    bases: { a: [{ id: 1, nome: "Razão 223", periodo: "11/2025" }], b: [] },
};

const LIVRE: StatusDaExportacao = { id: 3, export_status: null, export_progress: null, arquivo_exportado: null, erro: null };
const PRONTA: StatusDaExportacao = { ...LIVRE, export_status: "READY", export_progress: 100, arquivo_exportado: "/x/a.zip" };

/** O que o backend de mentira tem agora. */
let servidor: {
    job: JobConciliacao;
    notas: Nota[];
    contagem: NotasContadas;
    exportacao: StatusDaExportacao;
};

beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    servidor = {
        job: conciliacao(),
        notas: [nota(1), nota(2), nota(3)],
        contagem: {
            situacao: { dif: 143, nao: 1, nav: 0, conc: 1655 },
            grupo: { a: {}, b: {} },
            // Na ordem do banco, que não é a da tela.
            grupos: [
                { situacao: "conc", grupo: "Conciliado", notas: 1585 },
                { situacao: "conc", grupo: "Conciliado_Estorno", notas: 70 },
                { situacao: "dif", grupo: "Encontrado com diferença, BASE A MAIOR", notas: 77 },
                { situacao: "dif", grupo: "Encontrado com diferença, BASE B MAIOR", notas: 66 },
                { situacao: "nao", grupo: "Não encontrado", notas: 1 },
            ],
            linhas: { a: 1899, b: 1864 },
        },
        exportacao: LIVRE,
    };
    const resposta = (data: unknown) => ({ data }) as never;
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockResolvedValue(resposta({ data: [], total: 0 }));
    vi.mocked(fetchConciliacoes).mockImplementation(async () => resposta({ data: [] }));
    vi.mocked(getConciliacao).mockImplementation(async () => resposta({ job: servidor.job, metrics: { notas: servidor.contagem } }));
    vi.mocked(fetchAvisos).mockResolvedValue([]);
    vi.mocked(fetchNotas).mockImplementation(async (_, f) => {
        const { job, notas } = servidor;
        const comparou = job.etapas.includes("conciliacao");
        return {
            page: 1,
            pageSize: 50,
            total: notas.length,
            totalPages: 1,
            resumo: {
                situacao: { dif: comparou ? notas.length : 0, nao: 0, nav: 0, conc: 0 },
                grupo: { a: comparou ? {} : { "Documentos estornados": notas.length }, b: {} },
            },
            somas: { a: 0, b: 0, diferenca: 0 },
            colunas: {
                a: [{ nome: "nota", titulo: "Nota Fiscal", monetaria: false, padrao: true }],
                b: [{ nome: "nf", titulo: "NF", monetaria: false, padrao: true }],
            },
            searchColumns: [{ id: "__chaves__", label: "Todas as chaves" }],
            sinalInvertido: false,
            data: f.colunasA ? notas : [],
        };
    });
    vi.mocked(fetchNota).mockImplementation(async (_, id) => detalhe(servidor.notas.find((n) => n.id === id)!));
    vi.mocked(fetchExportStatus).mockImplementation(async () => resposta(servidor.exportacao));
    vi.mocked(exportConciliacao).mockImplementation(async () => {
        servidor.exportacao = { ...servidor.exportacao, export_status: "PENDING", export_progress: 0, erro: null };
        return resposta({ status: "export_started" });
    });
    vi.mocked(downloadConciliacaoFile).mockResolvedValue(resposta("zip"));
    vi.mocked(downloadFromResponse).mockReturnValue("Fornecedores.zip");
    vi.mocked(deleteConciliacao).mockResolvedValue(resposta({ success: true, failedFiles: 0 }));
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.innerHeight = 768;
});

function Lista() {
    useQuery({ queryKey: ["conciliacoes"], queryFn: () => fetchConciliacoes({ page: 1, pageSize: 20 }) });
    return <p>A lista de conciliações</p>;
}

const Repetida = () => <p>Nova conciliação {useLocation().search}</p>;

function abrir({ lista = false } = {}) {
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    if (lista) cache.setQueryData(["conciliacoes"], { data: { data: [servidor.job] } });
    const tela = render(
        <QueryClientProvider client={cache}>
            <MemoryRouter initialEntries={["/conciliacoes/3"]}>
                <Routes>
                    <Route element={<Layout />}>
                        <Route index element={<Lista />} />
                        <Route path="conciliacoes/:id" element={<Resultado />} />
                        <Route path="conciliacoes/new" element={<Repetida />} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { usuario: userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {}), sair: tela.unmount };
}

const painel = () => screen.findByRole("region", { name: "Nota selecionada" });
const alternar = () => screen.getByRole("button", { name: /^(Comparar campos|Recolher)$/ });
const campos = () => screen.findByRole("table", { name: "Campos da nota" });
/** A linha do campo, como texto: "10/10/2025|Data x Entrada|12/10/2025". */
const linhaDe = async (nome: string) => {
    const linhas = within(await campos()).getAllByRole("row");
    return linhas.find((l) => l.querySelector("[data-espinha]")?.textContent?.includes(nome))!;
};
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

// ---------------------------------------------------------------- painel da nota

it("em janela baixa o painel vem recolhido; Enter abre e recolhe, e a escolha fica guardada", async () => {
    const { usuario, sair } = abrir();
    expect(within(await painel()).getByRole("heading", { name: "Nota Fiscal N1" })).toBeInTheDocument();
    expect(alternar()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("table", { name: "Campos da nota" })).not.toBeInTheDocument();

    await usuario.keyboard("{Enter}");
    await campos();
    expect(alternar()).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("painelNota")).toBe("aberto");

    sair();
    abrir();
    await campos();

    await usuario.keyboard("{Enter}");
    expect(screen.queryByRole("table", { name: "Campos da nota" })).not.toBeInTheDocument();
    expect(localStorage.getItem("painelNota")).toBe("recolhido");
});

it("em janela alta vem aberto, até a pessoa recolher", async () => {
    window.innerHeight = 900;
    const { usuario } = abrir();
    await campos();
    await usuario.click(alternar());
    expect(screen.queryByRole("table", { name: "Campos da nota" })).not.toBeInTheDocument();
});

it("Enter num botão ou na busca é do botão e da busca", async () => {
    const { usuario } = abrir();
    await painel();
    screen.getByRole("button", { name: /^Conciliado/ }).focus();
    await usuario.keyboard("{Enter}");
    screen.getByRole("searchbox").focus();
    await usuario.keyboard("{Enter}");
    expect(localStorage.getItem("painelNota")).toBeNull();
});

it("Enter com o foco dentro do painel recolhe, e o foco fica no botão", async () => {
    window.innerHeight = 900;
    const { usuario } = abrir();
    const rolagem = (await campos()).parentElement!;
    rolagem.tabIndex = 0; // o Chromium põe no Tab o que rola; o jsdom não
    rolagem.focus();
    await usuario.keyboard("{Enter}");
    expect(screen.queryByRole("table", { name: "Campos da nota" })).not.toBeInTheDocument();
    expect(alternar()).toHaveFocus();
});

it("destaca só o campo que diverge, e não só pela cor", async () => {
    window.innerHeight = 900;
    vi.mocked(fetchNota).mockResolvedValue(
        detalhe(nota(1), {
            campos: [
                campo("Nota Fiscal", "NF", "123", "000123", true),
                campo("Data", "Entrada", "10/10/2025", "12/10/2025", false),
                campo("Histórico", "Obs", "compra", "nota", null),
                campo("Valor", "Total", 100, 103, false, true),
                campo("Fornecedor", null, "Ipê", null),
            ],
        }),
    );
    abrir();
    const divergentes = within(await campos())
        .getAllByRole("row")
        .filter((l) => /não bate/.test(l.textContent!));
    expect(divergentes.map((l) => l.querySelector("[data-espinha]")!.textContent)).toEqual([
        "Valor, não bate",
        "Data x Entrada, não bate",
    ]);
    // A marca aparece em quem diverge e em mais ninguém.
    expect(within(await campos()).getAllByRole("row").filter((l) => l.querySelector("svg"))).toEqual(divergentes);
    expect(await linhaDe("Valor")).toHaveTextContent("100,00Valor, não bate103,00");
    // Só de um lado: fica no lado dele, e o outro não diz nada.
    const [a, , b] = [...(await linhaDe("Fornecedor")).children];
    expect([a.textContent, b.textContent]).toEqual(["Ipê", ""]);
});

it("diz por que a nota está ali e por qual chave casou", async () => {
    abrir();
    await waitFor(async () => expect(await painel()).toHaveTextContent("A nota bate, o valor não. Casou por Nota Fiscal."));
});

it("nota com várias linhas lista todas, com o valor de cada uma", async () => {
    window.innerHeight = 900;
    servidor.notas = [nota(1, { linhasB: 3 })];
    const linha = (rowId: number, cfop: string, valor: number) => ({ rowId, base: "Livro", periodo: null, valor, valores: { nf: cfop } });
    vi.mocked(fetchNota).mockResolvedValue(
        detalhe(servidor.notas[0], { linhasB: [linha(1, "1101", 60), linha(2, "1556", 40), linha(3, "2102", -3)] }),
    );
    abrir();
    const linhas = within(await screen.findByRole("table", { name: "Linhas da fiscal" })).getAllByRole("row");
    expect(linhas.map((l) => l.textContent)).toEqual(["ValorNF", "60,001101", "40,001556", "\u22123,002102"]);
    expect(screen.getByText("3 linhas")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Linhas da contábil" })).not.toBeInTheDocument();
    // Os valores da primeira linha estão na lista: repetidos como campo da nota, pareceriam da nota toda.
    expect((await campos()).textContent).not.toContain("CFOP");
});

it("quando a lista de linhas para antes do fim, diz quantas são", async () => {
    window.innerHeight = 900;
    servidor.notas = [nota(1, { linhasB: 5000 })];
    const linhasB = Array.from({ length: 50 }, (_, i) => ({ rowId: i, base: "Livro", periodo: null, valor: 1, valores: { nf: "1101" } }));
    vi.mocked(fetchNota).mockResolvedValue(detalhe(servidor.notas[0], { linhasB, totalB: 5000 }));
    abrir();
    expect(await screen.findByText("50 de 5.000 linhas")).toBeInTheDocument();
});

it("os campos de uma nota nunca aparecem com o título de outra", async () => {
    window.innerHeight = 900;
    const soltar: Record<string, () => void> = {};
    vi.mocked(fetchNota).mockImplementation(async (_, id) => {
        await new Promise<void>((ok) => (soltar[id] = ok));
        return detalhe(servidor.notas.find((n) => n.id === id)!);
    });
    servidor.notas[1] = nota(2, { situacao: "nao", grupo: "Não encontrado", chave: null, linhasB: 0, valorB: null, diferenca: null });
    abrir();
    await painel();
    await act(async () => soltar.A1());
    expect(await campos()).toHaveTextContent("Fornecedor da A1");

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    const regiao = await painel();
    expect(within(regiao).getByRole("heading")).toHaveTextContent("Nota Fiscal N2");
    expect(regiao).toHaveTextContent("Só existe na contábil.");
    expect(regiao).not.toHaveTextContent("A1");
    expect(regiao).not.toHaveTextContent("Casou por");
    expect(regiao).not.toHaveTextContent("100,00");

    await waitFor(() => expect(soltar.A2).toBeDefined());
    await act(async () => soltar.A2());
    expect(await campos()).toHaveTextContent("Fornecedor da A2");
});

it("segurar a seta não pede uma nota de cada vez, e a última chega", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.notas = Array.from({ length: 40 }, (_, i) => nota(i + 1));
    abrir();
    await painel();
    await passar(1000);
    vi.mocked(fetchNota).mockClear();
    for (let i = 0; i < 30; i++) {
        fireEvent.keyDown(document.body, { key: "ArrowDown" });
        await passar(30);
    }
    await passar(1000);
    const pedidas = vi.mocked(fetchNota).mock.calls.map(([, id]) => id);
    expect(pedidas.at(-1)).toBe("A31");
    expect(pedidas.length).toBeLessThanOrEqual(2);
}, 20_000);

it("ao abrir o painel, a linha selecionada continua à vista", async () => {
    const vistas: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
        vistas.push(this);
    });
    const { usuario } = abrir();
    await painel();
    vistas.length = 0;
    await usuario.click(alternar());
    expect(vistas.map((e) => e.getAttribute("aria-selected"))).toEqual(["true"]);
});

it("ao voltar para uma lista, a nota lembrada fica à vista, e a lista sem lembrança abre no topo", async () => {
    const original = vi.mocked(fetchNotas).getMockImplementation()!;
    vi.mocked(fetchNotas).mockImplementation(async (id, f) => {
        const pagina = await original(id, f);
        return f.situacao === "conc" && f.colunasA ? { ...pagina, data: [nota(8), nota(9)] } : pagina;
    });
    const { usuario } = abrir();
    await painel();
    fireEvent.keyDown(document.body, { key: "End" });
    expect(await painel()).toHaveTextContent("Nota Fiscal N3");

    // O que aconteceu com a rolagem, na ordem.
    const passos: string[] = [];
    vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((y) => void passos.push(`topo ${y}`));
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
        passos.push(this.textContent!.match(/N\d/)![0]);
    });
    await usuario.click(screen.getByRole("button", { name: /^Conciliado/ }));
    await waitFor(async () => expect(await painel()).toHaveTextContent("Nota Fiscal N8"));
    expect(passos[0]).toBe("topo 0");
    expect(passos.slice(1).every((p) => p === "N8")).toBe(true); // a primeira: já está à vista
    passos.length = 0;
    await usuario.click(screen.getByRole("button", { name: /^Com diferença/ }));
    await waitFor(async () => expect(await painel()).toHaveTextContent("Nota Fiscal N3"));
    expect(passos).toEqual(["topo 0", "N3"]);
});

it("pede o detalhe com as colunas que estão na tabela", async () => {
    abrir();
    await painel();
    await waitFor(() => expect(fetchNota).toHaveBeenCalledWith(3, "A1", { colunasA: ["nota"], colunasB: ["nf"] }));
});

it("se os campos não vierem, o painel diz, e dá para tentar de novo", async () => {
    window.innerHeight = 900;
    vi.mocked(fetchNota).mockRejectedValueOnce({ response: { status: 500, data: { error: "banco ocupado" } } });
    const { usuario } = abrir();
    const regiao = await painel();
    expect(await within(regiao).findByRole("alert")).toHaveTextContent("banco ocupado");
    await usuario.click(within(regiao).getByRole("button", { name: "Tentar de novo" }));
    await campos();
    expect(alternar()).toHaveFocus(); // o botão clicado sumiu
});

it("sem nota na lista não há painel", async () => {
    servidor.notas = [];
    abrir();
    await screen.findByRole("grid");
    expect(screen.queryByRole("region", { name: "Nota selecionada" })).not.toBeInTheDocument();
});

it("copiar da tabela ou do painel troca o sinal de menos por hífen", async () => {
    window.innerHeight = 900;
    abrir();
    await campos();
    for (const alvo of [screen.getByRole("grid"), await campos()]) {
        const setData = vi.fn();
        vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "\u22123,00" } as Selection);
        const evento = createEvent.copy(alvo, { clipboardData: { setData } });
        fireEvent(alvo, evento);
        expect(setData).toHaveBeenCalledWith("text/plain", "-3,00");
        expect(evento.defaultPrevented).toBe(true);
    }
});

// ---------------------------------------------------------------- exportar

const abrirExportar = async (usuario: ReturnType<typeof userEvent.setup>) => {
    await usuario.click(await screen.findByRole("button", { name: "Exportar" }));
    return screen.findByRole("dialog", { name: "Exportar" });
};
const gerar = () => screen.getByRole("button", { name: "Gerar ZIP" });
const planilhas = () => screen.getAllByRole("checkbox").map((c) => [c.getAttribute("aria-label") ?? "", c.getAttribute("aria-checked")]);

it("vem só com o Comparativo marcado, e sem nada marcado não gera", async () => {
    const { usuario } = abrir();
    await abrirExportar(usuario);
    expect(planilhas()).toEqual([
        ["Comparativo", "true"],
        ["Base contábil", "false"],
        ["Base fiscal", "false"],
    ]);
    expect(screen.getByText(/contábil menos fiscal/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Baixar o último" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("checkbox", { name: "Comparativo" }));
    expect(gerar()).toBeDisabled();
});

it("em rodada sem conciliação, só as bases usadas, já marcadas", async () => {
    servidor.job = conciliacao(SO_ESTORNO);
    const { usuario } = abrir();
    await abrirExportar(usuario);
    expect(planilhas()).toEqual([["Base contábil", "true"]]);
    expect(screen.queryByText(/contábil menos fiscal/)).not.toBeInTheDocument();
    await usuario.click(gerar());
    expect(exportConciliacao).toHaveBeenCalledWith(3, ["base_a"]);
});

it("gera, mostra o progresso e baixa uma vez só, quando o arquivo está gravado", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = abrir();
    await abrirExportar(usuario);
    await usuario.click(gerar());
    expect(exportConciliacao).toHaveBeenCalledWith(3, ["comparativo"]);
    expect(await screen.findByRole("progressbar")).toBeInTheDocument();
    expect(gerar()).toHaveFocus();
    await usuario.click(gerar()); // enquanto gera, não pede outro
    expect(exportConciliacao).toHaveBeenCalledTimes(1);

    // EXPORT_DONE vem antes de o arquivo ser gravado.
    for (const [export_status, export_progress] of [["EXPORT_BUILDING_COMBINED", 5], ["EXPORT_DONE", 95]] as const) {
        servidor.exportacao = { ...servidor.exportacao, export_status, export_progress };
        await passar(2000);
        expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(export_progress));
        expect(downloadConciliacaoFile).not.toHaveBeenCalled();
    }
    servidor.exportacao = PRONTA;
    await passar(2000);
    await screen.findByRole("button", { name: "Baixar o último" });
    await passar(10_000);
    expect(downloadConciliacaoFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText(/Fornecedores\.zip/)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled(); // com o painel aberto, quem diz é ele
});

it("com um ZIP pronto, abrir a tela não baixa nada, e dá para baixar o último", async () => {
    servidor.exportacao = PRONTA;
    const { usuario } = abrir();
    await abrirExportar(usuario);
    const baixar = await screen.findByRole("button", { name: "Baixar o último" });
    expect(downloadConciliacaoFile).not.toHaveBeenCalled();
    let chegar!: () => void;
    vi.mocked(downloadConciliacaoFile).mockReturnValue(new Promise((ok) => (chegar = () => ok({ data: "zip" } as never))));
    await usuario.click(baixar);
    // Enquanto baixa, o botão fica, com o foco, e não pede de novo.
    expect(await screen.findByText("Baixando o ZIP")).toBeInTheDocument();
    expect(baixar).toHaveFocus();
    expect(baixar).toHaveAttribute("aria-disabled", "true");
    await usuario.click(baixar);
    await act(async () => chegar());
    expect(await screen.findByText(/Fornecedores\.zip/)).toBeInTheDocument();
    expect(baixar).toHaveFocus();
    expect(baixar).toHaveAttribute("aria-disabled", "false");
    expect(downloadConciliacaoFile).toHaveBeenCalledTimes(1);
});

it("uma consulta de antes do pedido não baixa o ZIP da exportação anterior", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.exportacao = PRONTA;
    // Saiu antes do pedido e chega depois dele, ainda dizendo que o ZIP está pronto.
    let atrasada!: () => void;
    vi.mocked(fetchExportStatus).mockImplementationOnce(
        () => new Promise((ok) => (atrasada = () => ok({ data: PRONTA } as never))),
    );
    const { usuario } = abrir();
    await abrirExportar(usuario);
    await usuario.click(gerar());
    await waitFor(() => expect(exportConciliacao).toHaveBeenCalledTimes(1));
    await act(async () => atrasada());
    await passar(4000);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(downloadConciliacaoFile).not.toHaveBeenCalled();
    servidor.exportacao = PRONTA;
    await passar(2000);
    await waitFor(() => expect(downloadConciliacaoFile).toHaveBeenCalledTimes(1));
});

it("a segunda exportação baixa de novo, e só quando ela termina", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = abrir();
    await abrirExportar(usuario);
    for (const vez of [1, 2]) {
        await usuario.click(gerar());
        await passar(4000);
        expect(screen.queryByRole("button", { name: "Baixar o último" })).not.toBeInTheDocument();
        expect(downloadConciliacaoFile).toHaveBeenCalledTimes(vez - 1);
        servidor.exportacao = PRONTA;
        await passar(2000);
        await waitFor(() => expect(downloadConciliacaoFile).toHaveBeenCalledTimes(vez));
        await screen.findByRole("button", { name: "Baixar o último" });
    }
});

it("a falha aparece no painel, com o motivo, e dá para gerar de novo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = abrir();
    await abrirExportar(usuario);
    await usuario.click(gerar());
    servidor.exportacao = { ...LIVRE, export_status: "FAILED", erro: "O disco está cheio." };
    await passar(2000);
    expect(await screen.findByRole("alert")).toHaveTextContent("O disco está cheio.");
    expect(downloadConciliacaoFile).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    await usuario.click(gerar());
    expect(exportConciliacao).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("se o pedido nem entra na fila, o painel diz", async () => {
    vi.mocked(exportConciliacao).mockRejectedValue({ response: { status: 500, data: { error: "banco ocupado" } } });
    const { usuario } = abrir();
    await abrirExportar(usuario);
    await usuario.click(gerar());
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    expect(gerar()).toHaveFocus();
    expect(toast.error).not.toHaveBeenCalled();
});

it("se o pedido nem entra na fila e o painel já fechou, um aviso rápido diz", async () => {
    let recusar!: () => void;
    vi.mocked(exportConciliacao).mockReturnValue(
        new Promise((_, falhou) => (recusar = () => falhou({ response: { status: 500, data: { error: "banco ocupado" } } }))),
    );
    const { usuario } = abrir();
    await abrirExportar(usuario);
    await usuario.click(gerar());
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await act(async () => recusar());
    expect(toast.error).toHaveBeenCalledTimes(1);
    const dito = JSON.stringify(vi.mocked(toast.error).mock.calls);
    expect(dito).toContain("Fornecedores 10/2025");
    expect(dito).toContain("banco ocupado");
});

it.each([
    ["dá certo", () => (servidor.exportacao = PRONTA)],
    ["falha", () => (servidor.exportacao = { ...LIVRE, export_status: "FAILED", erro: "O disco está cheio." })],
    ["não consegue baixar", () => {
        servidor.exportacao = PRONTA;
        vi.mocked(downloadConciliacaoFile).mockRejectedValue(new Error("rede"));
    }],
])("fechar o painel não cancela a exportação: quando ela %s, um aviso rápido diz", async (caso, terminar) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = abrir();
    await abrirExportar(usuario);
    await usuario.click(gerar());
    await screen.findByRole("progressbar");
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    terminar();
    await passar(2000);
    if (caso === "dá certo") {
        await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
        expect(JSON.stringify(vi.mocked(toast.success).mock.calls)).toContain("Fornecedores.zip");
        expect(downloadConciliacaoFile).toHaveBeenCalledTimes(1);
    } else {
        await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
        const dito = JSON.stringify(vi.mocked(toast.error).mock.calls);
        expect(dito).toContain("Fornecedores 10/2025");
        if (caso === "falha") expect(dito).toContain("O disco está cheio.");
    }
    await passar(10_000);
    expect(vi.mocked(toast.success).mock.calls.length + vi.mocked(toast.error).mock.calls.length).toBe(1);
});

it("exportação que já corria quando a tela abriu mostra o progresso, e não baixa sozinha", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.exportacao = { ...LIVRE, export_status: "EXPORT_BUILDING_A", export_progress: 33 };
    const { usuario } = abrir();
    await abrirExportar(usuario);
    expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "33");
    servidor.exportacao = PRONTA;
    await passar(2000);
    await screen.findByRole("button", { name: "Baixar o último" });
    expect(downloadConciliacaoFile).not.toHaveBeenCalled();
});

it("se a rodada não vier, Exportar diz, e dá para tentar de novo", async () => {
    vi.mocked(getConciliacao).mockRejectedValueOnce({ response: { status: 500, data: { error: "banco ocupado" } } });
    // Fora da tela do resultado, que já tem a rodada: é assim que a lista vai usar o painel.
    render(
        <QueryClientProvider client={new QueryClient()}>
            <PainelExportar jobId={3} aberto aoFechar={() => {}} />
        </QueryClientProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    expect(screen.queryByRole("button", { name: "Gerar ZIP" })).not.toBeInTheDocument();
    let chegar!: () => void;
    vi.mocked(getConciliacao).mockReturnValueOnce(
        new Promise((ok) => (chegar = () => ok({ data: { job: servidor.job, metrics: null } } as never))),
    );
    const tentar = screen.getByRole("button", { name: "Tentar de novo" });
    await userEvent.click(tentar);
    expect(tentar).toHaveFocus(); // enquanto busca, o botão não some
    expect(screen.getByRole("alert")).toHaveTextContent("Tentando de novo");
    await act(async () => chegar());
    expect(await screen.findByRole("checkbox", { name: "Comparativo" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(gerar()).toBeEnabled();
});

it("com o painel fechado e nada pedido, a tela não pergunta pela exportação", async () => {
    abrir();
    await painel();
    expect(fetchExportStatus).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- detalhes da rodada

const abrirDetalhes = async (usuario: ReturnType<typeof userEvent.setup>) => {
    await usuario.click(await screen.findByRole("button", { name: "Detalhes da rodada" }));
    return screen.findByRole("dialog", { name: "Detalhes da rodada" });
};
const fatos = (dialogo: HTMLElement) =>
    [...dialogo.querySelectorAll("dt")].map((dt) => {
        const ditos = [];
        for (let dd = dt.nextElementSibling; dd?.tagName === "DD"; dd = dd.nextElementSibling) ditos.push(dd.textContent);
        return [dt.textContent, ...ditos];
    });

it("mostra os avisos e depois o que a rodada usou, contado em notas", async () => {
    vi.mocked(fetchAvisos).mockResolvedValue([
        { id: 1, codigo: "X", severidade: "alerta", mensagem: "3 valores ilegíveis", quantidade: 3, exemplos: [] },
    ]);
    const { usuario } = abrir();
    const dialogo = await abrirDetalhes(usuario);
    const aviso = await within(dialogo).findByText("3 valores ilegíveis");
    expect(fetchAvisos).toHaveBeenCalledWith("conciliacao", 3);
    expect(aviso.compareDocumentPosition(dialogo.querySelector("dt")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(fatos(dialogo)).toEqual([
        ["Etapas", "Estorno, cancelamento e conciliação"],
        ["Contábil", "Razão 223, 10/2025 e 11/2025"],
        ["Fiscal", "Livro de Entradas, 10/2025"],
        ["Regras", "Razão x Entradas", "Estorno por documento", "Notas canceladas"],
        ["Mapeamento", "Entradas para Razão"],
        ["Grupos", "77 com contábil maior, 66 com fiscal maior, 1 não encontrada, 1.585 conciliadas, 70 estornadas"],
        ["Criada", "23/12/2026"],
    ]);
});

it("deixa de fora o que a rodada não usou, e conta os grupos dela", async () => {
    servidor.job = conciliacao(SO_ESTORNO);
    servidor.contagem = {
        situacao: { dif: 0, nao: 0, nav: 1, conc: 32 },
        grupo: { a: { "": 1001, "Documentos estornados": 1, Conciliado_Estorno: 32 }, b: {} },
        grupos: [],
        linhas: { a: 1034, b: 0 },
    };
    const { usuario } = abrir();
    expect(fatos(await abrirDetalhes(usuario))).toEqual([
        ["Etapas", "Estorno"],
        ["Contábil", "Razão 223, 11/2025"],
        ["Regras", "Estorno por documento"],
        ["Grupos", "32 estornadas, 1 estorno sem par, 1.001 sem marca"],
        ["Criada", "23/12/2026"],
    ]);
});

it("regra excluída depois da rodada não some calada", async () => {
    servidor.job = conciliacao({ config_estorno_nome: null, config_mapeamento_nome: null });
    const { usuario } = abrir();
    const ditos = Object.fromEntries(fatos(await abrirDetalhes(usuario)).map(([nome, ...resto]) => [nome, resto]));
    expect(ditos.Regras).toEqual(["Razão x Entradas", "A regra de estorno foi excluída", "Notas canceladas"]);
    expect(ditos.Mapeamento).toEqual(["O mapeamento foi excluído"]);
});

type Troca = NonNullable<JobConciliacao["nomes"]>[number];
const PERIODO: Troca = { lado: "b", coluna: "periodo", titulo: "Periodo", usada: "per_odo", tituloUsada: "Período" };
const nomesNosDetalhes = async (campos: Partial<JobConciliacao>) => {
    servidor.job = conciliacao({ bases: { a: [{ id: 1, nome: "Razão 223", periodo: "02/2030" }], b: [{ id: 3, nome: "Livro de Entradas", periodo: "02/2030" }] }, ...campos });
    const { usuario } = abrir();
    return fatos(await abrirDetalhes(usuario)).find(([nome]) => nome === "Colunas com outro nome");
};

it("diz que coluna foi usada no lugar de qual, com as bases do lado, e a cópia ABS não repete a linha", async () => {
    const valor: Troca = { lado: "a", coluna: "valor", titulo: "Valor", usada: "total", tituloUsada: "Total" };
    const nomes = [PERIODO, valor, { ...valor, coluna: "abs_valor", usada: "abs_total" }];
    expect(await nomesNosDetalhes({ nomes })).toEqual([
        "Colunas com outro nome",
        "Período no lugar de Periodo, em Livro de Entradas, 02/2030",
        "Total no lugar de Valor, em Razão 223, 02/2030",
    ]);
});

it("duas colunas diferentes com os mesmos títulos são duas linhas, com o nome no banco de cada uma, e as cópias não contam", async () => {
    const valor: Troca = { lado: "a", coluna: "valor", titulo: "Valor", usada: "total", tituloUsada: "Total" };
    const nomes = [valor, { ...valor, coluna: "abs_valor_2", usada: "abs_total_2" }, { ...valor, coluna: "valor_2", usada: "total_2" }, { ...valor, coluna: "abs_valor", usada: "abs_total" }];
    expect(await nomesNosDetalhes({ nomes })).toEqual([
        "Colunas com outro nome",
        "Total (total) no lugar de Valor (valor), em Razão 223, 02/2030",
        "Total (total_2) no lugar de Valor (valor_2), em Razão 223, 02/2030",
    ]);
});

it("a coluna da planilha que se chama Abs Valor não é cópia: a cópia dela é que não repete a linha", async () => {
    const propria: Troca = { lado: "a", coluna: "abs_valor", titulo: "Abs Valor", usada: "abs_total", tituloUsada: "Abs Total" };
    const nomes = [
        { ...propria, coluna: "abs_abs_valor", usada: "abs_abs_total" },
        propria,
        { ...propria, coluna: "abs_valor_2", usada: "abs_total_2" },
    ];
    expect(await nomesNosDetalhes({ nomes })).toEqual([
        "Colunas com outro nome",
        "Abs Total (abs_total) no lugar de Abs Valor (abs_valor), em Razão 223, 02/2030",
        "Abs Total (abs_total_2) no lugar de Abs Valor (abs_valor_2), em Razão 223, 02/2030",
    ]);
});

it("a sem título é dita pela letra, e a cópia ABS dela não repete a linha", async () => {
    const semTitulo: Troca = { lado: "b", coluna: "col_3", titulo: "Sem título, coluna D", usada: "col_2", tituloUsada: "Sem título, coluna C" };
    expect(await nomesNosDetalhes({ nomes: [{ ...semTitulo, coluna: "abs_col_3", usada: "abs_col_2" }, semTitulo] })).toEqual([
        "Colunas com outro nome",
        "Sem título, coluna C no lugar de Sem título, coluna D, em Livro de Entradas, 02/2030",
    ]);
});

it("com mais de uma base no lado, a troca diz todas", async () => {
    const b = [
        { id: 3, nome: "Livro de Entradas", periodo: "02/2030" },
        { id: 4, nome: "Livro de Saídas", periodo: "02/2030" },
    ];
    expect(await nomesNosDetalhes({ nomes: [PERIODO], bases: { a: [], b } })).toEqual([
        "Colunas com outro nome",
        "Período no lugar de Periodo, em Livro de Entradas, 02/2030 e Livro de Saídas, 02/2030",
    ]);
});

it.each([
    ["de antes de o app guardar", undefined],
    ["sem nenhuma", []],
])("rodada %s não fala de colunas com outro nome", async (_, nomes) => {
    expect(await nomesNosDetalhes({ nomes })).toBeUndefined();
});

it.each<[string, Partial<JobConciliacao>, string[], string[]]>([
    [
        "de quem não rodou, só se sabe quantas",
        {
            status: "FAILED",
            bases: { a: [{ id: 1, nome: "Razão 223", periodo: "10/2025" }], b: [] },
            basesExcluidas: { a: [70], b: [71, 72] },
        },
        ["Razão 223, 10/2025", "1 base excluída"],
        ["2 bases excluídas"],
    ],
    ["de quem rodou, o nome", { basesExcluidas: { a: [1], b: [3] } }, ["Razão 223, 10/2025 e 11/2025"], ["Livro de Entradas, 10/2025"]],
])("base excluída: %s", async (_, campos, contabil, fiscal) => {
    servidor.job = conciliacao(campos);
    const { usuario } = abrir();
    const ditos = Object.fromEntries(fatos(await abrirDetalhes(usuario)).map(([nome, ...resto]) => [nome, resto]));
    expect([ditos.Contábil, ditos.Fiscal]).toEqual([contabil, fiscal]);
});

it("rodada que falhou oferece Detalhes da rodada e Excluir, e não diz que os dados estão bem", async () => {
    servidor.job = conciliacao({ status: "FAILED", erro: "Falta a coluna Nota Fiscal." });
    vi.mocked(getConciliacao).mockResolvedValue({ data: { job: servidor.job, metrics: { notas: null } } } as never);
    const { usuario } = abrir();
    const dialogo = await abrirDetalhes(usuario);
    expect(within(dialogo).queryByText(/Nenhum problema/)).not.toBeInTheDocument();
    expect(fatos(dialogo).map(([nome]) => nome)).not.toContain("Grupos");
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Detalhes da rodada" })).toHaveFocus());

    expect(screen.queryByRole("button", { name: "Exportar" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Mais ações" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Detalhes da rodada", "Rodar de novo", "Excluir conciliação"]);
});

it("rodar de novo leva à nova conciliação com as escolhas desta", async () => {
    const { usuario } = abrir();
    await usuario.click(await screen.findByRole("button", { name: "Mais ações" }));
    await usuario.click(await screen.findByRole("menuitem", { name: "Rodar de novo" }));
    expect(await screen.findByText("Nova conciliação ?de=3")).toBeInTheDocument();
});

it("rodada em andamento não oferece Exportar nem Excluir", async () => {
    servidor.job = conciliacao({ status: "RUNNING" });
    abrir();
    expect(await screen.findByRole("button", { name: "Detalhes da rodada" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exportar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mais ações" })).not.toBeInTheDocument();
});

it("quem lê os detalhes quando a rodada termina continua lendo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.job = conciliacao({ status: "RUNNING" });
    const { usuario } = abrir();
    await abrirDetalhes(usuario);
    servidor.job = conciliacao();
    await passar(5000);
    await screen.findByRole("grid", { hidden: true });
    expect(screen.getByRole("dialog", { name: "Detalhes da rodada" })).toBeInTheDocument();
});

// ---------------------------------------------------------------- excluir

const abrirExcluir = async (usuario: ReturnType<typeof userEvent.setup>) => {
    await usuario.click(await screen.findByRole("button", { name: "Mais ações" }));
    const itens = await screen.findAllByRole("menuitem");
    expect(itens.map((i) => i.textContent)).toEqual(["Detalhes da rodada", "Rodar de novo", "Excluir conciliação"]);
    await usuario.click(itens[2]);
    return screen.findByRole("alertdialog", { name: "Excluir Fornecedores 10/2025?" });
};
const confirmar = () => screen.getByRole("button", { name: "Excluir conciliação" });

it("excluir diz o que vai junto, volta para a lista e ela se atualiza", async () => {
    const { usuario } = abrir({ lista: true });
    const dialogo = await abrirExcluir(usuario);
    expect(dialogo).toHaveTextContent("Apaga o resultado e o ZIP. Bases e regras continuam.");
    expect(dialogo).not.toHaveTextContent("sendo gerado");
    expect(screen.getByRole("button", { name: "Manter" })).toHaveFocus();
    const consultas = vi.mocked(getConciliacao).mock.calls.length;
    await usuario.click(confirmar());
    expect(await screen.findByText("A lista de conciliações")).toBeInTheDocument();
    expect(deleteConciliacao).toHaveBeenCalledWith(3);
    await waitFor(() => expect(fetchConciliacoes).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("Conciliação excluída");
    expect(toast.warning).not.toHaveBeenCalled();
    expect(getConciliacao).toHaveBeenCalledTimes(consultas); // ela não existe mais: ninguém pergunta por ela
});

it("com uma exportação em curso, excluir continua possível e diz que o ZIP termina antes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.exportacao = { ...LIVRE, export_status: "EXPORT_BUILDING_A", export_progress: 33 };
    const { usuario } = abrir();
    const dialogo = await abrirExcluir(usuario);
    const espera = "O ZIP que está sendo gerado precisa terminar antes.";
    expect(await within(dialogo).findByText(espera)).toBeInTheDocument();
    expect(confirmar()).toBeEnabled();
    // Ele terminou: a frase deixa de valer.
    servidor.exportacao = PRONTA;
    await passar(2000);
    await waitFor(() => expect(within(dialogo).queryByText(espera)).not.toBeInTheDocument());
    expect(downloadConciliacaoFile).not.toHaveBeenCalled();
});

it("se algum arquivo ficou no disco, um aviso diz", async () => {
    vi.mocked(deleteConciliacao).mockResolvedValue({ data: { success: true, failedFiles: 2 } } as never);
    const { usuario } = abrir();
    await abrirExcluir(usuario);
    await usuario.click(confirmar());
    await screen.findByText("A lista de conciliações");
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(toast.warning).mock.calls)).toContain("2 arquivos");
});

it("se não conseguir excluir, o erro fica no diálogo, que continua aberto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(deleteConciliacao).mockRejectedValueOnce({ response: { status: 500, data: { error: "banco ocupado" } } });
    const { usuario } = abrir();
    const dialogo = await abrirExcluir(usuario);
    await usuario.click(confirmar());
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("banco ocupado");
    expect(screen.queryByText("A lista de conciliações")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Manter" }));

    await abrirExcluir(usuario);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
