import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { pegarArquivos } from "@/lib/arquivosPendentes";
import { downloadFromResponse } from "@/lib/download";
import type { Contagem } from "@/lib/situacao";
import { fetchAvisos } from "@/services/avisosService";
import { fetchBases } from "@/services/baseService";
import {
    deleteConciliacao,
    downloadConciliacaoFile,
    exportConciliacao,
    fetchConciliacoes,
    fetchExportStatus,
    fetchPendencias,
    getConciliacao,
    type StatusDaExportacao,
} from "@/services/conciliacaoService";
import { fetchLicenseStatus } from "@/services/licenseService";
import Conciliacoes from "./Conciliacoes";

vi.mock("@/lib/download");
vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/conciliacaoService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() } }));

const base = (id: number, nome: string, periodo: string | null, linhas: number | null = null): BaseDoJob => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return { id, nome, periodo, periodoChave: ano ? `${ano}-${mes}` : null, linhas };
};
const RAZAO = base(1, "Razão 223", "11/2025", 1034);
const LIVRO = base(2, "Livro de Entradas", "11/2025", 1024);

const contado = (situacao: Partial<Contagem>, linhas = { a: 1034, b: 1024 }, grupo = { a: {}, b: {} }): JobConciliacao["resumo"] => ({
    situacao: { dif: 0, nao: 0, nav: 0, conc: 0, ...situacao },
    grupo,
    grupos: [],
    linhas,
});
const CONTADO = contado({ dif: 73, nao: 115, nav: 27, conc: 901 });
const SUMIU = contado({}, { a: 0, b: 0 });

const rodada = (campos: Partial<JobConciliacao> = {}): JobConciliacao => ({
    id: 1,
    nome: "Fornecedores 11/2025",
    status: "DONE",
    etapas: ["estorno", "cancelamento", "conciliacao"],
    config_conciliacao_id: 7,
    bases: { a: [RAZAO], b: [LIVRO] },
    resumo: CONTADO,
    avisos: 0,
    created_at: "2026-12-23 12:00:00",
    ...campos,
});
const RODANDO: Partial<JobConciliacao> = { status: "RUNNING", pipeline_stage: "conciliando", resumo: null };
const NA_FILA: Partial<JobConciliacao> = { status: "PENDING", pipeline_stage: "queued", resumo: null };
const FALHOU: Partial<JobConciliacao> = { status: "FAILED", resumo: null, erro: "Falta a coluna Nota Fiscal na base Razão 224." };

const LIVRE = { export_status: null, export_progress: null, arquivo_exportado: null, erro: null };
const PRONTA = { ...LIVRE, export_status: "READY", export_progress: 100, arquivo_exportado: "/x/a.zip" };

/** O que o backend de mentira tem agora. As rodadas, da mais nova para a mais antiga. */
let servidor: { rodadas: JobConciliacao[]; pendencias: Pendencia[]; bases: number; zips: Record<number, Omit<StatusDaExportacao, "id">> };
const resposta = (data: unknown) => ({ data }) as never;

beforeEach(() => {
    vi.resetAllMocks();
    pegarArquivos();
    servidor = { rodadas: [rodada()], pendencias: [], bases: 2, zips: {} };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchConciliacoes).mockImplementation(async ({ page, pageSize }) => {
        const total = servidor.rodadas.length;
        const data = servidor.rodadas.slice((page - 1) * pageSize, page * pageSize);
        return resposta({ page, pageSize, total, totalPages: Math.ceil(total / pageSize), data });
    });
    vi.mocked(fetchPendencias).mockImplementation(async () => resposta({ data: servidor.pendencias }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: [], total: servidor.bases }));
    vi.mocked(getConciliacao).mockImplementation(async (id) =>
        resposta({ job: servidor.rodadas.find((r) => r.id === id), metrics: { notas: null } }),
    );
    vi.mocked(fetchAvisos).mockResolvedValue([]);
    vi.mocked(fetchExportStatus).mockImplementation(async (id) => resposta({ id, ...(servidor.zips[id] ?? LIVRE) }));
    vi.mocked(exportConciliacao).mockImplementation(async (id) => {
        servidor.zips[id] = { ...LIVRE, export_status: "PENDING", export_progress: 0 };
        return resposta({ status: "export_started" });
    });
    vi.mocked(downloadConciliacaoFile).mockResolvedValue(resposta("zip"));
    vi.mocked(downloadFromResponse).mockReturnValue("Fornecedores.zip");
    vi.mocked(deleteConciliacao).mockImplementation(async (id) => {
        servidor.rodadas = servidor.rodadas.filter((r) => r.id !== id);
        return resposta({ success: true, failedFiles: 0 });
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

function Endereco() {
    const { pathname, search } = useLocation();
    return <p data-testid="endereco">{pathname + search}</p>;
}
const endereco = () => screen.getByTestId("endereco").textContent;

function abrir(cache = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } })) {
    const tela = render(
        <QueryClientProvider client={cache}>
            <MemoryRouter>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route index element={<Conciliacoes />} />
                        <Route path="*" element={<p>Outra tela</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { usuario: userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {}), cache, sair: tela.unmount };
}

const tabela = () =>
    waitFor(() => {
        const achada = screen.getByRole("table", { name: "Conciliações" });
        expect(achada).toHaveAttribute("aria-busy", "false");
        return achada;
    });
/** As três células da linha com este texto, quando ela aparecer. */
const linha = async (texto: string) => {
    await tabela();
    return waitFor(() => {
        const linhas = screen.getAllByRole("row");
        const daVez = linhas.find((l) => l.textContent!.includes(texto));
        if (!daVez) throw new Error(`Nenhuma linha com "${texto}":\n${linhas.map((l) => l.textContent).join("\n")}`);
        const [a, espinha, b] = within(daVez).getAllByRole("cell");
        return { a, espinha, b };
    });
};
const nomes = () =>
    within(screen.getByRole("table", { name: "Conciliações" }))
        .getAllByRole("heading")
        .map((h) => h.textContent);
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const abrirMenu = async (usuario: ReturnType<typeof userEvent.setup>, nome: string) => {
    await usuario.click(await screen.findByRole("button", { name: `Mais ações de ${nome}` }));
    return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
};
const escolher = (usuario: ReturnType<typeof userEvent.setup>, item: string) =>
    usuario.click(screen.getByRole("menuitem", { name: item }));

// ---------------------------------------------------------------- a linha

it("cada conciliação é uma linha do T, com o nome levando ao resultado", async () => {
    const { usuario } = abrir();
    const { a, espinha, b } = await linha("Fornecedores 11/2025");
    expect(a).toHaveTextContent(/^Razão 22311\/2025, 1\.034 linhas$/);
    expect(espinha).toHaveTextContent("215 pendentes de 1.116 notas");
    expect(within(espinha).getByRole("img", { name: /73 com diferença, 115 não encontradas/ })).toBeInTheDocument();
    expect(b).toHaveTextContent(/^Livro de Entradas11\/2025, 1\.024 linhas$/);
    expect(within(await tabela()).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Contábil", "Conciliação", "Fiscal"]);

    await usuario.click(within(espinha).getByRole("link", { name: "Fornecedores 11/2025" }));
    expect(endereco()).toBe("/conciliacoes/1");
});

it("as linhas são as da rodada, e não as que a base tem hoje", async () => {
    servidor.rodadas = [rodada({ bases: { a: [{ ...RAZAO, linhas: 5 }], b: [LIVRO] } })];
    abrir();
    expect((await linha("Fornecedores")).a).toHaveTextContent("1.034 linhas");
});

it("diz no singular o que é um", async () => {
    servidor.rodadas = [rodada({ resumo: contado({ dif: 1 }, { a: 1, b: 2 }) })];
    abrir();
    const { a, espinha } = await linha("Fornecedores");
    expect(a).toHaveTextContent(/1 linha$/);
    expect(espinha).toHaveTextContent("1 pendente de 1 nota");
    expect(espinha).not.toHaveTextContent("1 notas");
});

it("duas bases do mesmo lado: quantas são, os períodos, e os nomes ao passar o mouse", async () => {
    const outra = base(3, "Razão 224", "10/2025", 865);
    servidor.rodadas = [rodada({ ...NA_FILA, bases: { a: [RAZAO, outra], b: [LIVRO] } })];
    abrir();
    const { a } = await linha("Fornecedores");
    expect(a).toHaveTextContent(/^2 bases juntas10 e 11\/2025, 1\.899 linhas$/);
    expect(within(a).getByText("2 bases juntas")).toHaveAttribute("title", "Razão 223, 11/2025\nRazão 224, 10/2025");
});

it("período que não é mês e ano aparece como foi digitado", async () => {
    servidor.rodadas = [rodada({ bases: { a: [base(1, "Razão", "2º trimestre")], b: [base(2, "Livro", null)] } })];
    abrir();
    const { a, b } = await linha("Fornecedores");
    expect(a).toHaveTextContent(/^Razão2º trimestre, 1\.034 linhas$/);
    expect(b).toHaveTextContent(/^Livro1\.024 linhas$/);
});

it("rodada só de estorno diz o que marcou, e que o outro lado não foi usado", async () => {
    servidor.rodadas = [
        rodada({
            nome: "Só estornos",
            etapas: ["estorno"],
            config_conciliacao_id: null,
            bases: { a: [RAZAO], b: [] },
            resumo: contado({}, { a: 1034, b: 0 }, { a: { Conciliado_Estorno: 32, "": 1002 }, b: {} }),
        }),
    ];
    abrir();
    const { espinha, b } = await linha("Só estornos");
    expect(espinha).toHaveTextContent("32 linhas estornadas de 1.034");
    expect(espinha).not.toHaveTextContent("pendente");
    expect(within(espinha).queryByRole("img")).not.toBeInTheDocument();
    expect(b).toHaveTextContent(/^Não usada nesta rodada$/);
});

it("estorno e cancelamento sem comparar: uma frase para cada base", async () => {
    servidor.rodadas = [
        rodada({
            etapas: ["estorno", "cancelamento"],
            resumo: contado({}, { a: 1034, b: 1024 }, { a: { "": 1034 }, b: { "NF Cancelada": 1, "": 1023 } } as never),
        }),
    ];
    abrir();
    const { espinha } = await linha("Fornecedores");
    expect(espinha).toHaveTextContent("Nenhuma linha estornada de 1.034");
    expect(espinha).toHaveTextContent("1 linha cancelada de 1.024");
});

it("lado cuja base não existe mais não parece que não foi usado", async () => {
    servidor.rodadas = [rodada({ ...NA_FILA, bases: { a: [], b: [LIVRO] } })];
    abrir();
    expect((await linha("Fornecedores")).a).toHaveTextContent(/^Base não encontrada$/);
});

it("nomes iguais ganham a data de criação; no mesmo dia, a hora também", async () => {
    vi.stubEnv("TZ", "America/Sao_Paulo");
    servidor.rodadas = [
        rodada({ id: 4, nome: "Impostos", created_at: "2026-12-24 13:05:00" }),
        rodada({ id: 3, nome: "Impostos", created_at: "2026-12-24 12:00:00" }),
        rodada({ id: 2, nome: "Sozinha" }),
        rodada({ id: 1, nome: "Fretes", created_at: "2026-12-23 12:00:00" }),
        rodada({ id: 5, nome: "Fretes", created_at: "2026-12-20 12:00:00" }),
    ];
    abrir();
    expect((await linha("Impostos")).espinha).toHaveTextContent("Criada em 24/12/2026, 10:05");
    expect((await linha("09:00")).espinha).toHaveTextContent("Criada em 24/12/2026, 09:00");
    expect((await linha("23/12/2026")).espinha).toHaveTextContent(/FretesCriada em 23\/12\/2026(?!,)/);
    expect((await linha("Sozinha")).espinha).not.toHaveTextContent("Criada");
    // Quem lê os links um a um também distingue as duas.
    expect(screen.getAllByRole("link", { name: "Impostos" })[0]).toHaveAccessibleDescription("Criada em 24/12/2026, 10:05");
});

it("com nome igual a outro na tela, o menu e o diálogo de excluir dizem a data que a linha mostra", async () => {
    servidor.rodadas = [
        rodada({ id: 3, nome: "Igual", created_at: "2026-12-24 13:05:00" }),
        rodada({ id: 2, nome: "Igual", created_at: "2026-12-22 12:00:00" }),
        rodada(),
    ];
    const { usuario } = abrir();
    await linha("Criada em 22/12/2026");
    await abrirMenu(usuario, "Igual, criada em 22/12/2026");
    await escolher(usuario, "Excluir conciliação");
    expect(await screen.findByRole("alertdialog", { name: "Excluir Igual, criada em 22/12/2026?" })).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Excluir conciliação" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(deleteConciliacao).toHaveBeenCalledWith(2);
    // A outra ficou sozinha com o nome: a data não é mais precisa.
    expect(screen.getByRole("button", { name: "Mais ações de Igual" })).toBeInTheDocument();
});

it("conciliação sem nome aparece pelo número", async () => {
    servidor.rodadas = [rodada({ id: 12, nome: null })];
    abrir();
    expect(await screen.findByRole("link", { name: "Conciliação 12" })).toHaveAttribute("href", "/conciliacoes/12");
});

// ---------------------------------------------------------------- estados

it("rodando diz a etapa, sem percentual, com as linhas que as bases têm", async () => {
    servidor.rodadas = [rodada({ ...RODANDO, pipeline_progress: 40 })];
    abrir();
    const { a, espinha } = await linha("Fornecedores");
    expect(espinha).toHaveTextContent("Comparando as duas bases");
    expect(a).toHaveTextContent("1.034 linhas");
    expect(document.body.textContent).not.toContain("%");
});

it("na fila diz quando começa; sem saber as linhas de todas as bases, não diz número nenhum", async () => {
    servidor.rodadas = [rodada({ ...NA_FILA, bases: { a: [RAZAO, base(3, "Razão", "12/2025", null)], b: [LIVRO] } })];
    abrir();
    const { a, espinha } = await linha("Fornecedores");
    expect(espinha).toHaveTextContent("Na fila, começa quando a anterior terminar");
    expect(a).toHaveTextContent(/^2 bases juntas11 e 12\/2025$/);
});

it("a que falhou mantém o nome, diz o motivo e leva à regra", async () => {
    servidor.rodadas = [rodada(FALHOU)];
    abrir();
    const { espinha } = await linha("Fornecedores");
    expect(within(espinha).getByRole("link", { name: "Fornecedores 11/2025" })).toHaveAttribute("href", "/conciliacoes/1");
    expect(espinha).toHaveTextContent("Não rodouFalta a coluna Nota Fiscal na base Razão 224.");
    expect(within(espinha).getByRole("link", { name: "Corrigir as regras" })).toHaveAttribute("href", "/configs/conciliacao/7");
});

it("sem regra de conciliação, não há o que corrigir; sem motivo, a linha diz isso", async () => {
    servidor.rodadas = [rodada({ ...FALHOU, erro: null, config_conciliacao_id: null })];
    abrir();
    const { espinha } = await linha("Não rodou");
    expect(espinha).toHaveTextContent("A rodada parou sem dizer o motivo.");
    expect(screen.queryByRole("link", { name: "Corrigir as regras" })).not.toBeInTheDocument();
});

it("o erro inteiro, com as quebras de linha, está nos Detalhes", async () => {
    const erro = Array.from({ length: 12 }, (_, i) => `A coluna "Coluna ${i}" não existe na base "Livro".`).join("\n");
    servidor.rodadas = [rodada({ ...FALHOU, erro })];
    const { usuario } = abrir();
    await abrirMenu(usuario, "Fornecedores 11/2025");
    await escolher(usuario, "Detalhes da rodada");
    const painel = await screen.findByRole("dialog", { name: "Detalhes da rodada" });
    const dito = await within(painel).findByText(/Coluna 11/);
    expect(dito.textContent).toBe(erro);
});

it("sem a contagem, a linha aparece sem número, e ele entra sozinho quando chega", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada({ resumo: null })];
    abrir();
    const { a, espinha } = await linha("Fornecedores");
    expect(espinha).toHaveTextContent(/^Fornecedores 11\/2025$/);
    expect(within(espinha).queryByRole("img")).not.toBeInTheDocument();
    expect(a).toHaveTextContent("1.034 linhas");

    servidor.rodadas = [rodada()];
    await passar(5000);
    expect((await linha("Fornecedores")).espinha).toHaveTextContent("215 pendentes de 1.116 notas");
});

it("resultado apagado: a linha diz, e não oferece Exportar", async () => {
    servidor.rodadas = [rodada({ resumo: SUMIU })];
    const { usuario } = abrir();
    const { a, espinha } = await linha("Fornecedores");
    expect(espinha).toHaveTextContent("O resultado desta conciliação não existe mais");
    expect(espinha).not.toHaveTextContent(/pendente/);
    expect(within(espinha).queryByRole("img")).not.toBeInTheDocument();
    expect(a).toHaveTextContent("1.034 linhas");
    expect(await abrirMenu(usuario, "Fornecedores 11/2025")).toEqual(["Detalhes da rodada", "Rodar de novo", "Excluir conciliação"]);
});

it("avisos: quantos são, e o clique abre os Detalhes da rodada", async () => {
    servidor.rodadas = [rodada({ id: 2, nome: "Uma", avisos: 1 }), rodada({ avisos: 2 }), rodada({ id: 3, nome: "Limpa" })];
    const { usuario } = abrir();
    expect((await linha("Limpa")).espinha).not.toHaveTextContent("aviso");
    expect(within((await linha("Uma")).espinha).getByRole("button", { name: "1 aviso" })).toBeInTheDocument();
    const botao = screen.getByRole("button", { name: "2 avisos" });
    await usuario.click(botao);
    expect(await screen.findByRole("dialog", { name: "Detalhes da rodada" })).toBeInTheDocument();
    expect(getConciliacao).toHaveBeenCalledWith(1);
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(botao).toHaveFocus());
});

// ---------------------------------------------------------------- menu

it.each<[string, Partial<JobConciliacao>, string[]]>([
    ["com resultado", {}, ["Detalhes da rodada", "Rodar de novo", "Exportar", "Excluir conciliação"]],
    ["que falhou", FALHOU, ["Detalhes da rodada", "Rodar de novo", "Excluir conciliação"]],
    ["rodando", RODANDO, ["Detalhes da rodada"]],
    ["na fila", NA_FILA, ["Detalhes da rodada"]],
])("o menu da rodada %s", async (_, campos, itens) => {
    servidor.rodadas = [rodada(campos)];
    const { usuario } = abrir();
    expect(await abrirMenu(usuario, "Fornecedores 11/2025")).toEqual(itens);
});

it("Rodar de novo abre Nova conciliação a partir desta", async () => {
    servidor.rodadas = [rodada({ id: 3 })];
    const { usuario } = abrir();
    await abrirMenu(usuario, "Fornecedores 11/2025");
    await escolher(usuario, "Rodar de novo");
    expect(endereco()).toBe("/conciliacoes/new?de=3");
});

it("a exportação pedida segue com o painel fechado: a linha diz, e o ZIP baixa sozinho", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = abrir();
    await abrirMenu(usuario, "Fornecedores 11/2025");
    await escolher(usuario, "Exportar");
    await usuario.click(await screen.findByRole("button", { name: "Gerar ZIP" }));
    await screen.findByRole("progressbar");
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect((await linha("Fornecedores")).espinha).toHaveTextContent("Gerando o ZIP");
    const consultas = vi.mocked(fetchConciliacoes).mock.calls.length;

    servidor.zips = { 1: PRONTA };
    await passar(2000);
    await waitFor(() => expect(downloadConciliacaoFile).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("ZIP de Fornecedores 11/2025 baixado", { description: "Fornecedores.zip" });
    expect((await linha("Fornecedores")).espinha).not.toHaveTextContent("Gerando o ZIP");
    expect(fetchConciliacoes).toHaveBeenCalledTimes(consultas); // quem espera o ZIP é a consulta dele
});

it("duas exportações ao mesmo tempo: cada uma baixa o seu ZIP", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada({ id: 2, nome: "Impostos" }), rodada()];
    const { usuario } = abrir();
    for (const nome of ["Impostos", "Fornecedores 11/2025"]) {
        await abrirMenu(usuario, nome);
        await escolher(usuario, "Exportar");
        await usuario.click(await screen.findByRole("button", { name: "Gerar ZIP" }));
        await screen.findByRole("progressbar");
        await usuario.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    }
    servidor.zips = { 1: PRONTA, 2: PRONTA };
    await passar(2000);
    await waitFor(() => expect(vi.mocked(downloadConciliacaoFile).mock.calls.flat().sort()).toEqual([1, 2]));
});

it("a exportação que a lista ainda dá como em curso só aparece se a consulta dela confirmar", async () => {
    servidor.rodadas = [rodada({ export_status: "EXPORT_BUILDING_A" })];
    servidor.zips = { 1: { ...LIVRE, export_status: "FAILED", erro: "O app fechou antes." } };
    abrir();
    await waitFor(() => expect(fetchExportStatus).toHaveBeenCalledWith(1));
    expect((await linha("Fornecedores")).espinha).not.toHaveTextContent("Gerando o ZIP");
});

// ---------------------------------------------------------------- o que falta fazer

const pendencia = (campos: Partial<Pendencia> = {}): Pendencia => ({
    periodo: "2025-12",
    a: [{ id: 8, nome: "Razão 223", linhas: 283 }],
    b: [],
    ...campos,
});
const LIVRO_12 = { id: 4, nome: "Livro de Entradas", linhas: 311 };

it("falta a base fiscal: diz qual, antes das conciliações, e leva a importar com lado e período", async () => {
    servidor.pendencias = [pendencia()];
    const { usuario } = abrir();
    const { a, espinha, b } = await linha("Falta a base fiscal de 12/2025");
    expect(nomes()).toEqual(["Falta a base fiscal de 12/2025", "Fornecedores 11/2025"]);
    expect(a).toHaveTextContent(/^Razão 22312\/2025, 283 linhas$/);
    expect(espinha).toHaveTextContent("Importe o arquivo para conciliar este período.");
    await usuario.click(within(b).getByRole("button", { name: "Importar 12/2025" }));
    expect(endereco()).toBe("/bases/new?lado=FISCAL&periodo=12/2025");
    expect(pegarArquivos()).toBeNull();
});

function soltar(alvo: HTMLElement, arquivos: File[]) {
    for (const tipo of ["dragOver", "drop"] as const) {
        const evento = createEvent[tipo](alvo, { dataTransfer: { files: arquivos, types: ["Files"] } });
        fireEvent(alvo, evento);
        if (tipo === "dragOver") expect(evento.defaultPrevented).toBe(true);
    }
}
const planilha = (nome: string) => new File(["x"], nome);

it("falta a base contábil: soltar os arquivos ali leva os dois juntos, com o lado que falta", async () => {
    servidor.pendencias = [pendencia({ a: [], b: [LIVRO_12] })];
    abrir();
    const { a, b } = await linha("Falta a base contábil de 12/2025");
    expect(b).toHaveTextContent("Livro de Entradas12/2025, 311 linhas");
    const soltos = [planilha("razao_1.xlsx"), planilha("razao_2.xlsx")];
    soltar(within(a).getByRole("button", { name: "Importar 12/2025" }), soltos);
    expect(endereco()).toBe("/bases/new?lado=CONTABIL&periodo=12/2025");
    expect(pegarArquivos()).toEqual({ lado: "CONTABIL", arquivos: soltos });
});

it("arquivo solto fora da área não abre no lugar do app", async () => {
    abrir();
    const alvo = await tabela();
    const evento = createEvent.drop(alvo, { dataTransfer: { files: [planilha("a.txt")], types: ["Files"] } });
    fireEvent(alvo, evento);
    expect(evento.defaultPrevented).toBe(true);
    expect(endereco()).toBe("/");
});

const outro = { id: 9, nome: "Razão 224", linhas: 17 };
it.each<[string, Partial<Pendencia>, string]>([
    ["uma de cada lado: as duas vão marcadas", { b: [LIVRO_12] }, "/conciliacoes/new?a=8&b=4"],
    ["várias contábeis: a pessoa escolhe", { a: [pendencia().a[0], outro], b: [LIVRO_12] }, "/conciliacoes/new?b=4"],
    ["várias fiscais: a pessoa escolhe", { b: [LIVRO_12, outro] }, "/conciliacoes/new?a=8"],
    ["várias dos dois lados", { a: [pendencia().a[0], outro], b: [LIVRO_12, outro] }, "/conciliacoes/new"],
])("período com as duas bases, %s", async (_, campos, destino) => {
    servidor.pendencias = [pendencia(campos)];
    abrir();
    const { espinha } = await linha("Ainda não conciliado");
    expect(within(espinha).getByRole("link", { name: "Conciliar 12/2025" })).toHaveAttribute("href", destino);
});

it("várias bases que ninguém juntou não são “bases juntas”", async () => {
    servidor.pendencias = [pendencia({ a: [pendencia().a[0], outro], b: [LIVRO_12] })];
    abrir();
    expect((await linha("Ainda não conciliado")).a).toHaveTextContent(/^2 bases12\/2025, 300 linhas$/);
});

it("se só o que falta não veio, a lista funciona sem ele", async () => {
    vi.mocked(fetchPendencias).mockRejectedValue({ response: { status: 500, data: { error: "não deu" } } });
    abrir();
    expect((await linha("Fornecedores")).espinha).toHaveTextContent("215 pendentes");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("se o que falta não veio, perguntar de novo quando a rodada termina não esconde a lista", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(fetchPendencias).mockRejectedValueOnce({ response: { status: 500 } });
    servidor.rodadas = [rodada(RODANDO)];
    abrir();
    await linha("Comparando as duas bases");
    servidor.rodadas = [rodada()];
    vi.mocked(fetchPendencias).mockReturnValueOnce(new Promise(() => {}));
    await passar(2000);
    expect(fetchPendencias).toHaveBeenCalledTimes(2);
    expect((await linha("Fornecedores")).espinha).toHaveTextContent("215 pendentes");
});

// ---------------------------------------------------------------- cabeçalho

it.each<[string, Partial<JobConciliacao>[], Partial<Pendencia>[], string]>([
    ["o que roda e o que espera", [NA_FILA, RODANDO], [{}], "Uma conciliação rodando e uma na fila."],
    ["só o que roda", [RODANDO], [], "Uma conciliação rodando."],
    ["só a fila", [NA_FILA, NA_FILA, NA_FILA], [], "3 conciliações na fila."],
    ["a primeira pendência", [{}], [{}, { periodo: "2025-11" }], "A base contábil de 12/2025 ainda não tem par fiscal."],
    ["pendência com várias", [{}], [{ a: [], b: [LIVRO_12, outro] }], "As bases fiscais de 12/2025 ainda não têm par contábil."],
    ["pendência dos dois lados", [{}], [{ b: [LIVRO_12] }], "As bases de 12/2025 ainda não foram conciliadas."],
])("o texto de apoio diz %s", async (_, rodadas, pendencias, texto) => {
    servidor.rodadas = rodadas.map((campos, i) => rodada({ id: 9 - i, ...campos }));
    servidor.pendencias = pendencias.map(pendencia);
    abrir();
    await tabela();
    expect(await screen.findByText(texto)).toBeInTheDocument();
});

it("Nova conciliação e Importar base estão no cabeçalho", async () => {
    abrir();
    await linha("Fornecedores");
    expect(screen.getByRole("heading", { level: 1, name: "Conciliações" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nova conciliação" })).toHaveAttribute("href", "/conciliacoes/new");
    expect(screen.getByRole("link", { name: "Importar base" })).toHaveAttribute("href", "/bases/new");
});

// ---------------------------------------------------------------- páginas e exclusão

const muitas = (n: number) => Array.from({ length: n }, (_, i) => rodada({ id: n - i, nome: `Rodada ${n - i}` }));
const deAte = (de: number, ate: number) => Array.from({ length: de - ate + 1 }, (_, i) => `Rodada ${de - i}`);
const maisAntigas = () => screen.queryByRole("button", { name: "Mostrar mais antigas" });

it("são 20 por vez; Mostrar mais antigas traz as outras e põe o foco na primeira que chegou", async () => {
    servidor.rodadas = muitas(45);
    const { usuario } = abrir();
    await tabela();
    await waitFor(() => expect(nomes()).toEqual(deAte(45, 26)));
    await usuario.click(maisAntigas()!);
    await waitFor(() => expect(nomes()).toEqual(deAte(45, 6)));
    expect(fetchConciliacoes).toHaveBeenLastCalledWith({ page: 2, pageSize: 20 });
    expect(screen.getByRole("link", { name: "Rodada 25" })).toHaveFocus();
    await usuario.click(maisAntigas()!);
    await waitFor(() => expect(nomes()).toEqual(deAte(45, 1)));
    expect(screen.getByRole("link", { name: "Rodada 5" })).toHaveFocus();
    expect(maisAntigas()).not.toBeInTheDocument();
});

it("se a página seguinte não vier, a tela diz e as que já estavam ficam", async () => {
    servidor.rodadas = muitas(21);
    const { usuario } = abrir();
    await linha("Rodada 21");
    vi.mocked(fetchConciliacoes).mockRejectedValueOnce({ response: { status: 500 } });
    await usuario.click(maisAntigas()!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mostrar as mais antigas.");
    expect(nomes()).toEqual(deAte(21, 2));
    await usuario.click(maisAntigas()!);
    await waitFor(() => expect(nomes()).toEqual(deAte(21, 1)));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
    ["uma rodada nova", () => servidor.rodadas.unshift(rodada({ id: 46, nome: "Rodada 46" })), deAte(46, 7)],
    ["uma exclusão", () => servidor.rodadas.splice(3, 1), deAte(45, 5).filter((n) => n !== "Rodada 42")],
])("%s entre uma página e outra não repete nem pula linha", async (_, mudar, esperado) => {
    servidor.rodadas = muitas(45);
    const { usuario } = abrir();
    await linha("Rodada 45");
    mudar();
    await usuario.click(maisAntigas()!);
    await waitFor(() => expect(nomes()).toEqual(esperado));
});

it("excluir com duas páginas: a lista já está certa quando o diálogo fecha, e o foco vai para a linha seguinte", async () => {
    servidor.rodadas = muitas(45);
    const { usuario } = abrir();
    await linha("Rodada 45");
    await usuario.click(maisAntigas()!);
    await linha("Rodada 6");
    await abrirMenu(usuario, "Rodada 30");
    await escolher(usuario, "Excluir conciliação");
    expect(await screen.findByRole("alertdialog", { name: "Excluir Rodada 30?" })).toBeInTheDocument();
    servidor.pendencias = [pendencia()];
    await usuario.click(screen.getByRole("button", { name: "Excluir conciliação" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(nomes()).toEqual(["Falta a base fiscal de 12/2025", ...deAte(45, 5).filter((n) => n !== "Rodada 30")]);
    expect(toast.success).toHaveBeenCalledWith("Conciliação excluída");
    await waitFor(() => expect(screen.getByRole("link", { name: "Rodada 29" })).toHaveFocus());
});

it.each([
    ["a primeira", 3, "Rodada 3", "Rodada 2"],
    ["a última", 3, "Rodada 1", "Rodada 2"],
    ["a última da página, com outra vindo no lugar", 21, "Rodada 2", "Rodada 1"],
    ["a única", 1, "Rodada 1", "Nova conciliação"],
])("excluir %s: o foco vai para o nome ao lado, ou para Nova conciliação", async (_, quantas, nome, destino) => {
    servidor.rodadas = muitas(quantas);
    servidor.pendencias = [pendencia()];
    const { usuario } = abrir();
    await linha("Falta a base fiscal");
    await abrirMenu(usuario, nome);
    await escolher(usuario, "Excluir conciliação");
    await usuario.click(await screen.findByRole("button", { name: "Excluir conciliação" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("link", { name: destino })).toHaveFocus());
});

it("excluir a única, sem base nenhuma: a tela de primeiro uso aparece com o foco na página", async () => {
    servidor.bases = 0;
    const { usuario } = abrir();
    await abrirMenu(usuario, "Fornecedores 11/2025");
    await escolher(usuario, "Excluir conciliação");
    await usuario.click(await screen.findByRole("button", { name: "Excluir conciliação" }));
    expect(await screen.findByRole("heading", { name: "Comece pelas duas bases", hidden: true })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
});

it("Manter fecha o diálogo e devolve o foco ao menu da linha", async () => {
    const { usuario } = abrir();
    await abrirMenu(usuario, "Fornecedores 11/2025");
    await escolher(usuario, "Excluir conciliação");
    await usuario.click(await screen.findByRole("button", { name: "Manter" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mais ações de Fornecedores 11/2025" })).toHaveFocus());
    expect(deleteConciliacao).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- atualização

const anuncio = () => screen.getAllByRole("status").map((r) => r.textContent).join("");

it("pergunta a cada 2 s enquanto há rodada, anuncia o fim e pergunta de novo o que falta", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada(RODANDO)];
    abrir();
    await linha("Comparando as duas bases");
    expect(anuncio()).toBe("");
    const consultas = vi.mocked(fetchConciliacoes).mock.calls.length;
    await passar(2000);
    expect(fetchConciliacoes).toHaveBeenCalledTimes(consultas + 1);
    expect(fetchPendencias).toHaveBeenCalledTimes(1);

    servidor.rodadas = [rodada()];
    servidor.pendencias = [pendencia()];
    await passar(2000);
    await linha("Falta a base fiscal de 12/2025");
    expect(anuncio()).toBe("Fornecedores 11/2025 terminou, 215 pendentes de 1.116 notas");
    expect(Object.values(toast).flatMap((t) => vi.mocked(t as () => void).mock.calls)).toEqual([]);

    const paradas = vi.mocked(fetchConciliacoes).mock.calls.length;
    await passar(20_000);
    expect(fetchConciliacoes).toHaveBeenCalledTimes(paradas);
});

it("o fim da rodada é anunciado também com um painel aberto", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada({ id: 2, nome: "Impostos", ...RODANDO }), rodada()];
    const { usuario } = abrir();
    await linha("Impostos");
    await abrirMenu(usuario, "Fornecedores 11/2025");
    await escolher(usuario, "Detalhes da rodada");
    await screen.findByRole("dialog", { name: "Detalhes da rodada" });
    servidor.rodadas = [rodada({ id: 2, nome: "Impostos" }), rodada()];
    await passar(2000);
    // `getByRole` não vê o que está com `aria-hidden`, como o leitor de tela.
    await waitFor(() => expect(anuncio()).toBe("Impostos terminou, 215 pendentes de 1.116 notas"));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

/** Cada mensagem que chega à região viva: o leitor de tela lê quando ela muda, e não quando o app quis dizer. */
function ouvir() {
    const regiao = screen.getByRole("status");
    const ditas: string[] = [];
    new MutationObserver(() => ditas.push(regiao.textContent!)).observe(regiao, { childList: true, characterData: true, subtree: true });
    return ditas;
}

it("duas rodadas iguais que terminam uma depois da outra são anunciadas as duas", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const [nova, velha] = [rodada({ id: 2 }), rodada({ id: 1 })];
    servidor.rodadas = [{ ...nova, ...RODANDO }, { ...velha, ...RODANDO }];
    abrir();
    await linha("Comparando as duas bases");
    const ditas = ouvir();
    servidor.rodadas = [{ ...nova, ...RODANDO }, velha];
    await passar(2000);
    servidor.rodadas = [nova, velha];
    await passar(2000);
    const fim = "Fornecedores 11/2025 terminou, 215 pendentes de 1.116 notas";
    await waitFor(() => expect(ditas).toEqual([fim, fim]));
});

it("a que terminou com a pessoa em outra tela é anunciada quando ela volta, uma vez só", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada(RODANDO)];
    const { sair, cache } = abrir();
    await linha("Comparando as duas bases");
    sair();
    servidor.rodadas = [rodada()];
    await passar(10_000);

    const volta = abrir(cache);
    const ditas = ouvir();
    await linha("215 pendentes");
    await passar(10_000);
    expect(ditas).toEqual(["Fornecedores 11/2025 terminou, 215 pendentes de 1.116 notas"]);
    volta.sair();

    abrir(cache);
    const depois = ouvir();
    await linha("215 pendentes");
    await passar(10_000);
    expect(depois).toEqual([]);
    expect(anuncio()).toBe("");
});

it("anuncia a que falhou, e na primeira carga não anuncia nada", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada({ id: 3, nome: "Impostos", ...RODANDO }), rodada({ id: 2, ...FALHOU }), rodada()];
    abrir();
    await linha("Impostos");
    expect(anuncio()).toBe("");
    servidor.rodadas = [rodada({ id: 3, nome: "Impostos", ...FALHOU }), ...servidor.rodadas.slice(1)];
    await passar(2000);
    await waitFor(() => expect(anuncio()).toBe("Impostos não rodou"));
});

// ---------------------------------------------------------------- vazia, falha e carregamento

const COMECO = "Comece pelas duas bases";

it("sem base e sem conciliação: o T vazio, com um lugar para cada arquivo", async () => {
    servidor = { ...servidor, rodadas: [], bases: 0 };
    const { usuario } = abrir();
    expect(await screen.findByRole("heading", { level: 1, name: COMECO })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Contábil", "Depois disso", "Fiscal"]);
    expect(screen.queryByRole("link", { name: "Nova conciliação" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: /^Solte o arquivo contábil/ }));
    expect(endereco()).toBe("/bases/new?lado=CONTABIL");
});

it("no primeiro uso, soltar os arquivos no lado fiscal leva a importar com eles", async () => {
    servidor = { ...servidor, rodadas: [], bases: 0 };
    abrir();
    const soltos = [planilha("livro.xlsx"), planilha("livro_2.xlsx")];
    soltar(await screen.findByRole("button", { name: /^Solte o arquivo fiscal/ }), soltos);
    expect(endereco()).toBe("/bases/new?lado=FISCAL");
    expect(pegarArquivos()).toEqual({ lado: "FISCAL", arquivos: soltos });
});

it("bases apagadas não escondem o histórico", async () => {
    servidor.bases = 0;
    abrir();
    await linha("Fornecedores");
    expect(screen.queryByText(COMECO)).not.toBeInTheDocument();
});

it("com base, sem conciliação e sem pendência: leva a Nova conciliação", async () => {
    servidor.rodadas = [];
    abrir();
    const { espinha } = await linha("Nenhuma conciliação ainda");
    expect(within(espinha).getByRole("link", { name: "Nova conciliação" })).toHaveAttribute("href", "/conciliacoes/new");
});

it("com base, sem conciliação e com pendência: só o que falta fazer", async () => {
    servidor.rodadas = [];
    servidor.pendencias = [pendencia()];
    abrir();
    await linha("Falta a base fiscal de 12/2025");
    expect(screen.queryByText("Nenhuma conciliação ainda")).not.toBeInTheDocument();
});

it("enquanto carrega, e ao voltar com a primeira base, a tela de primeiro uso não pisca", async () => {
    let entregar!: () => void;
    vi.mocked(fetchConciliacoes).mockReturnValueOnce(
        new Promise((ok) => (entregar = () => ok(resposta({ page: 1, pageSize: 20, total: 0, totalPages: 0, data: [] })))),
    );
    servidor = { ...servidor, rodadas: [], bases: 0 };
    const { cache, sair } = abrir();
    expect(screen.getByRole("heading", { level: 1, name: "Conciliações" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Conciliações" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(COMECO)).not.toBeInTheDocument();
    entregar();
    await screen.findByText(COMECO);
    sair();

    // Importou a primeira base: o que está guardado ainda é o de antes.
    servidor = { ...servidor, bases: 1, pendencias: [pendencia()] };
    const viu = vi.fn();
    const olho = new MutationObserver(() => document.body.textContent!.includes(COMECO) && viu());
    olho.observe(document.body, { childList: true, subtree: true, characterData: true });
    abrir(cache);
    expect(screen.queryByText(COMECO)).not.toBeInTheDocument();
    await linha("Falta a base fiscal de 12/2025");
    olho.disconnect();
    expect(viu).not.toHaveBeenCalled();
});

it("se a lista não vier, a tela diz e oferece tentar de novo, e não mostra lista vazia", async () => {
    servidor.pendencias = [pendencia()];
    vi.mocked(fetchConciliacoes).mockRejectedValueOnce({ response: { status: 500, data: { error: "banco ocupado" } } });
    const { usuario } = abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    // Sem a lista, não se sabe se algo está rodando: o cabeçalho não diz o que fazer.
    expect(screen.queryByText(/ainda não tem par/)).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(COMECO)).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await linha("Fornecedores");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("sem saber se há bases, não dá para dizer que é o primeiro uso", async () => {
    servidor.rodadas = [];
    vi.mocked(fetchBases).mockRejectedValue({ response: { status: 500, data: { error: "não deu" } } });
    const { usuario } = abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("não deu");
    vi.mocked(fetchBases).mockResolvedValue(resposta({ data: [], total: servidor.bases }));
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await linha("Nenhuma conciliação ainda");
});

it("se uma atualização falhar, a lista fica, e a tela diz", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.rodadas = [rodada(RODANDO)];
    abrir();
    await linha("Comparando as duas bases");
    vi.mocked(fetchConciliacoes).mockRejectedValueOnce({ response: { status: 500 } });
    await passar(2000);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível atualizar a lista.");
    await linha("Fornecedores");
    await passar(2000);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});
