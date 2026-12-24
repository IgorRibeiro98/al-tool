import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { downloadFromResponse } from "@/lib/download";
import {
    deleteRun,
    downloadExportFile,
    getExportStatus,
    getRun,
    listRuns,
    startRun,
    type AtribuicaoRun,
    type BaseDaAtribuicao,
} from "@/services/atribuicaoService";
import { fetchAvisos } from "@/services/avisosService";
import { fetchBases } from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import Atribuicoes from "./Atribuicoes";

vi.mock("@/lib/download");
vi.mock("@/services/atribuicaoService", async (original) => ({
    ...(await original<object>()),
    deleteRun: vi.fn(),
    downloadExportFile: vi.fn(),
    getExportStatus: vi.fn(),
    getRun: vi.fn(),
    listRuns: vi.fn(),
    startRun: vi.fn(),
}));
vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

const base = (id: number, tipo: BaseType, nome: string, linhas: number | null, campos: Partial<BaseDaAtribuicao> = {}): BaseDaAtribuicao => ({
    id, tipo, nome, linhas, periodo: "11/2025", periodoChave: "2025-11", excluida: false, relida: false, ...campos,
});
const RAZAO = base(1, "CONTABIL", "Razão 223", 1034);
const LIVRO = base(2, "FISCAL", "Livro de Entradas", 1024);
const titulos = (...nomes: string[]) => nomes.map((titulo, i) => ({ nome: `c${i}`, titulo }));

const copia = (campos: Partial<AtribuicaoRun> = {}): AtribuicaoRun => ({
    id: 1,
    nome: null,
    status: "DONE",
    mode_write: "OVERWRITE",
    base_origem_id: 2,
    base_destino_id: 1,
    base_origem: LIVRO,
    base_destino: RAZAO,
    selected_columns: ["c0", "c1"],
    colunas: titulos("CFOP", "Situação"),
    update_original_base: true,
    linhas: 901,
    total_destino: 1034,
    avisos: 0,
    export_status: null,
    created_at: "2026-12-23 12:00:00",
    updated_at: "2026-12-23 12:00:00",
    ...campos,
});
const POR_INICIAR: Partial<AtribuicaoRun> = { status: "CREATED", linhas: null, total_destino: null };
const NA_FILA: Partial<AtribuicaoRun> = { ...POR_INICIAR, status: "PENDING" };
const RODANDO: Partial<AtribuicaoRun> = { ...POR_INICIAR, status: "RUNNING", pipeline_stage: "casando" };
const FALHOU: Partial<AtribuicaoRun> = { ...POR_INICIAR, status: "FAILED", erro: 'A base "Livro" não tem mais esta coluna: CFOP.' };

/** O que o backend de mentira tem agora, da mais nova para a mais antiga. */
let servidor: { runs: AtribuicaoRun[]; bases: Array<Pick<Base, "id" | "tipo" | "nome">> };
const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, error?: string) => ({ response: { status, data: { error } } });
let mudancas = 0;
const mudar = (id: number, campos: Partial<AtribuicaoRun>) => {
    const updated_at = `2026-12-23 13:00:${String(++mudancas).padStart(2, "0")}`;
    servidor.runs = servidor.runs.map((r) => (r.id === id ? { ...r, ...campos, updated_at } : r));
};

beforeEach(() => {
    vi.resetAllMocks();
    mudancas = 0;
    // Todo arquivo que monta um roteador imprime isto, que não é daqui.
    const { warn } = console;
    vi.spyOn(console, "warn").mockImplementation((...ditos) => void (/Future Flag/.test(String(ditos[0])) || warn(...ditos)));
    servidor = { runs: [copia()], bases: [RAZAO, LIVRO] };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(listRuns).mockImplementation(async (page = 1, pageSize = 20, status) => {
        const doFiltro = servidor.runs.filter((r) => !status || r.status === status);
        const porSituacao: Record<string, number> = {};
        for (const r of servidor.runs) porSituacao[r.status] = (porSituacao[r.status] ?? 0) + 1;
        const total = doFiltro.length;
        const data = doFiltro.slice((page - 1) * pageSize, page * pageSize);
        return resposta({ page, pageSize, total, totalPages: Math.ceil(total / pageSize), data, porSituacao });
    });
    vi.mocked(getRun).mockImplementation(async (id) => resposta(servidor.runs.find((r) => r.id === id)));
    vi.mocked(startRun).mockImplementation(async (id) => {
        mudar(id, NA_FILA);
        return resposta({});
    });
    vi.mocked(deleteRun).mockImplementation(async (id) => {
        servidor.runs = servidor.runs.filter((r) => r.id !== id);
        return resposta({ success: true, failedFiles: 0 });
    });
    vi.mocked(getExportStatus).mockResolvedValue(resposta({ status: "ready" }));
    vi.mocked(downloadExportFile).mockResolvedValue(resposta("xlsx"));
    vi.mocked(downloadFromResponse).mockReturnValue("atribuicao_1.xlsx");
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases, total: servidor.bases.length }));
    vi.mocked(fetchAvisos).mockResolvedValue([]);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

function Endereco() {
    const { pathname, search } = useLocation();
    return <p data-testid="endereco">{pathname + search}</p>;
}
const endereco = () => screen.getByTestId("endereco").textContent;

function abrir(onde = "/atribuicoes", cache = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } })) {
    const tela = render(
        <QueryClientProvider client={cache}>
            <MemoryRouter initialEntries={[onde]}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="atribuicoes" element={<Atribuicoes />} />
                        <Route path="*" element={<p>Outra tela</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { usuario: userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {}), cache, sair: tela.unmount };
}

/** As três células da linha com este texto, quando ela aparecer. */
const linha = (texto: string) =>
    waitFor(() => {
        const linhas = within(screen.getByRole("table", { name: "Atribuições" })).getAllByRole("row");
        const daVez = linhas.find((l) => l.textContent!.includes(texto));
        if (!daVez) throw new Error(`Nenhuma linha com "${texto}":\n${linhas.map((l) => l.textContent).join("\n")}`);
        const [a, espinha, b] = within(daVez).getAllByRole("cell");
        return { a, espinha, b };
    });
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
type Usuario = ReturnType<typeof userEvent.setup>;
const abrirMenu = async (usuario: Usuario, nome = "CFOP e Situação") => {
    await usuario.click(await screen.findByRole("button", { name: `Mais ações de ${nome}` }));
    return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
};
const escolher = (usuario: Usuario, item: string) => usuario.click(screen.getByRole("menuitem", { name: item }));
const anuncio = () => screen.getAllByRole("status")[0].textContent;

// ---------------------------------------------------------------- a linha

it("cada atribuição é uma linha do T, com as colunas copiadas levando ao resultado", async () => {
    const { usuario } = abrir();
    const { a, espinha, b } = await linha("CFOP e Situação");
    expect(a).toHaveTextContent(/^Razão 22311\/2025, 1\.034 linhas$/);
    expect(espinha).toHaveTextContent("Achou par para 901 de 1.034 linhas");
    expect(b).toHaveTextContent(/^Livro de Entradas11\/2025, 1\.024 linhas$/);
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Contábil", "Cópia", "Fiscal"]);
    await usuario.click(within(espinha).getByRole("link", { name: "CFOP e Situação" }));
    expect(endereco()).toBe("/atribuicoes/1");
});

it.each([
    ["da fiscal para a contábil", "left", {}],
    ["da contábil para a fiscal", "right", { base_origem: RAZAO, base_destino: { ...LIVRO, linhas: 1034 }, base_origem_id: 1, base_destino_id: 2 }],
])("a seta aponta para o destino, %s, e a contábil fica sempre à esquerda", async (dito, seta, campos) => {
    servidor.runs = [copia(campos)];
    abrir();
    const { a, espinha, b } = await linha("CFOP");
    expect(a).toHaveTextContent("Razão 223");
    expect(b).toHaveTextContent("Livro de Entradas");
    expect(espinha.querySelector(`svg.lucide-arrow-${seta}`)).toBeInTheDocument();
    expect(espinha.querySelectorAll("svg[class*=lucide-arrow]")).toHaveLength(1);
    expect(within(espinha).getByRole("link")).toHaveAccessibleDescription(expect.stringContaining(dito));
});

it("o nome que a pessoa deu aparece junto das colunas", async () => {
    servidor.runs = [copia({ nome: "CFOP de novembro" })];
    abrir();
    const { espinha } = await linha("CFOP e Situação");
    expect(within(espinha).getByText("CFOP de novembro")).toBeInTheDocument();
    expect(within(espinha).getByRole("link", { name: "CFOP e Situação" })).toHaveAccessibleDescription(/CFOP de novembro/);
    expect(screen.getByRole("button", { name: "Mais ações de CFOP de novembro" })).toBeInTheDocument();
});

it("doze colunas: o nome inteiro está no link e no título", async () => {
    const doze = Array.from({ length: 12 }, (_, i) => `Coluna ${i + 1}`);
    servidor.runs = [copia({ colunas: titulos(...doze) })];
    abrir();
    const inteiro = `${doze.slice(0, 11).join(", ")} e Coluna 12`;
    expect(await screen.findByRole("link", { name: inteiro })).toHaveAttribute("title", inteiro);
});

it.each<[string, number | null, number | null, string]>([
    ["nenhuma linha com par", 0, 1034, "Não achou par para nenhuma das 1.034 linhas"],
    ["só as que casaram, sem o total", 901, null, "Achou par para 901 linhas"],
    ["nenhuma, sem o total", 0, null, "Não achou par para nenhuma linha"],
    ["uma", 1, 1, "Achou par para 1 de 1 linha"],
])("contagem: %s", async (_, linhas, total_destino, frase) => {
    servidor.runs = [copia({ linhas, total_destino, base_destino: { ...RAZAO, linhas: total_destino } })];
    abrir();
    const { a, espinha } = await linha("CFOP");
    expect(within(espinha).getByText(frase)).toBeInTheDocument();
    expect(a.textContent).toBe(total_destino == null ? "Razão 22311/2025" : `Razão 22311/2025, ${total_destino === 1 ? "1 linha" : "1.034 linhas"}`);
});

it("contagem que ainda não veio não vira zero, e entra sozinha", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia({ linhas: null, total_destino: null, base_destino: { ...RAZAO, linhas: null } })];
    abrir();
    const { espinha } = await linha("CFOP");
    expect(espinha.textContent).not.toMatch(/par para|linha|\d/);
    servidor.runs = [copia()];
    await passar(5000);
    await linha("Achou par para 901 de 1.034 linhas");
});

it("duas com as mesmas colunas se distinguem pelas bases; se nem isso, pela criação", async () => {
    vi.stubEnv("TZ", "America/Sao_Paulo");
    const outubro = { base_origem: { ...LIVRO, id: 4, periodo: "10/2025", periodoChave: "2025-10" } };
    servidor.runs = [copia({ id: 3 }), copia({ id: 2, created_at: "2026-12-20 12:00:00" }), copia({ id: 1, ...outubro })];
    abrir();
    await linha("Criada em 20/12/2026");
    expect(screen.getAllByRole("button", { name: /^Mais ações de/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
        "Mais ações de CFOP e Situação, de Livro de Entradas, 11/2025 para Razão 223, 11/2025, criada em 23/12/2026",
        "Mais ações de CFOP e Situação, de Livro de Entradas, 11/2025 para Razão 223, 11/2025, criada em 20/12/2026",
        "Mais ações de CFOP e Situação, de Livro de Entradas, 10/2025 para Razão 223, 11/2025",
    ]);
    expect((await linha("10/2025")).espinha).not.toHaveTextContent("Criada");
});

// ---------------------------------------------------------------- estados

it("a que ainda não rodou diz isso e oferece Iniciar; dois cliques iniciam uma vez", async () => {
    servidor.runs = [copia(POR_INICIAR)];
    const { usuario } = abrir();
    const { espinha } = await linha("Ainda não rodou");
    expect(espinha).not.toHaveTextContent("par para");
    await usuario.dblClick(within(espinha).getByRole("button", { name: "Iniciar CFOP e Situação" }));
    await linha("Na fila, começa quando a anterior terminar");
    expect(startRun).toHaveBeenCalledTimes(1);
    // O botão sumiu: o foco ficou na linha.
    expect(screen.getByRole("link", { name: "CFOP e Situação" })).toHaveFocus();
    // A base de destino vai mudar: as telas dela acompanham.
    expect(vi.mocked(fetchBases).mock.calls.length).toBeGreaterThan(1);
});

it("se não deu para iniciar, a linha diz por quê, e dá para tentar de novo", async () => {
    servidor.runs = [copia(POR_INICIAR)];
    vi.mocked(startRun).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = abrir();
    await usuario.click(await screen.findByRole("button", { name: /^Iniciar/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A cópia não começou: banco ocupado");
    await usuario.click(screen.getByRole("button", { name: /^Iniciar/ }));
    await linha("Na fila");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("iniciada em outra janela: a lista só se atualiza", async () => {
    servidor.runs = [copia(POR_INICIAR)];
    const { usuario } = abrir();
    await linha("Ainda não rodou");
    mudar(1, RODANDO);
    vi.mocked(startRun).mockRejectedValueOnce(recusa(409, "já está rodando"));
    await usuario.click(screen.getByRole("button", { name: /^Iniciar/ }));
    await linha("Procurando o par de cada linha");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
    ["casando", "Procurando o par de cada linha"],
    ["gravando", "Gravando na base contábil"],
    ["created", "Preparando as bases"],
])("rodando, na etapa %s", async (pipeline_stage, dito) => {
    servidor.runs = [copia({ ...RODANDO, pipeline_stage, pipeline_progress: 40 })];
    abrir();
    const { espinha } = await linha(dito);
    expect(espinha.textContent).not.toMatch(/%|gravando|casando/);
    expect(within(espinha).queryByRole("button", { name: /^Iniciar/ })).not.toBeInTheDocument();
});

it("a que falhou diz o motivo e dá para iniciar de novo", async () => {
    servidor.runs = [copia(FALHOU)];
    const { usuario } = abrir();
    const { espinha } = await linha("Não rodou");
    expect(espinha).toHaveTextContent('A base "Livro" não tem mais esta coluna: CFOP.');
    await usuario.click(within(espinha).getByRole("button", { name: /^Iniciar de novo/ }));
    await linha("Na fila");
});

it("falhou sem dizer o motivo", async () => {
    servidor.runs = [copia({ ...FALHOU, erro: null })];
    abrir();
    await linha("A cópia parou sem dizer o motivo.");
});

it("avisos: quantos são, e o clique abre a lista deles", async () => {
    servidor.runs = [copia({ avisos: 2 }), copia({ id: 2, nome: "Uma", avisos: 1 }), copia({ id: 3, nome: "Limpa" })];
    vi.mocked(fetchAvisos).mockResolvedValue([
        { id: 1, codigo: "ATRIBUICAO_AMBIGUA", severidade: "alerta", mensagem: "3 linhas têm mais de um valor", quantidade: 3, exemplos: [] },
    ]);
    const { usuario } = abrir();
    expect((await linha("Limpa")).espinha).not.toHaveTextContent("aviso");
    expect(screen.getByRole("button", { name: "1 aviso" })).toBeInTheDocument();
    const botao = screen.getByRole("button", { name: "2 avisos" });
    await usuario.click(botao);
    const painel = await screen.findByRole("dialog", { name: "Avisos" });
    expect(await within(painel).findByText("3 linhas têm mais de um valor")).toBeInTheDocument();
    expect(fetchAvisos).toHaveBeenCalledWith("atribuicao", 1);
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(botao).toHaveFocus());
});

// ---------------------------------------------------------------- bases que mudaram

it("base excluída: a linha continua, com o nome dela, e diz que ela foi excluída", async () => {
    servidor.runs = [copia({ base_origem: { ...LIVRO, excluida: true } })];
    abrir();
    const { b, espinha } = await linha("CFOP");
    expect(b).toHaveTextContent("Livro de Entradas11/2025, 1.024 linhasBase excluída");
    expect(within(espinha).getByRole("link", { name: "CFOP e Situação" })).toBeInTheDocument();
});

it("base que não se sabe qual era: o lado dela é o que sobra", async () => {
    servidor.runs = [copia({ base_destino: null })];
    abrir();
    const { a, b, espinha } = await linha("CFOP");
    expect(a).toHaveTextContent(/^Base excluída$/);
    expect(b).toHaveTextContent("Livro de Entradas");
    expect(espinha.querySelector("svg.lucide-arrow-left")).toBeInTheDocument();
});

it("sem nenhuma das duas, não inventa o sentido", async () => {
    servidor.runs = [copia({ base_destino: null, base_origem: null })];
    abrir();
    const { a, b, espinha } = await linha("CFOP");
    expect([a.textContent, b.textContent]).toEqual(["Base excluída", "Base excluída"]);
    expect(espinha.querySelector("svg[class*=lucide-arrow]")).not.toBeInTheDocument();
    expect(espinha.textContent).not.toMatch(/para a /);
});

it.each<[string, Partial<AtribuicaoRun>]>([["por iniciar", POR_INICIAR], ["que falhou", FALHOU]])(
    "atribuição %s com uma base excluída não oferece Iniciar, e diz o que fazer",
    async (_, campos) => {
        servidor.runs = [copia({ ...campos, base_origem: { ...LIVRO, excluida: true } })];
        abrir();
        const { espinha } = await linha("CFOP");
        expect(within(espinha).queryByRole("button", { name: /^Iniciar/ })).not.toBeInTheDocument();
        expect(espinha).toHaveTextContent("A base fiscal foi excluída, e esta cópia não pode mais rodar.");
        expect(espinha).not.toHaveTextContent("não tem mais esta coluna");
        expect(within(espinha).getByRole("link", { name: "Nova atribuição" })).toHaveAttribute("href", "/atribuicoes/new");
    },
);

it("destino lido de novo depois: a linha diz que a cópia não está mais nele", async () => {
    servidor.runs = [copia({ base_destino: { ...RAZAO, relida: true }, base_origem: { ...LIVRO, relida: true } })];
    abrir();
    const { a, b } = await linha("CFOP");
    expect(a).toHaveTextContent("Lida de novo depois: a cópia não está mais nela");
    expect(b).not.toHaveTextContent("Lida de novo");
});

it("sem saber se a base foi lida antes ou depois da rodada, a linha não diz que a cópia se perdeu", async () => {
    servidor.runs = [copia({ base_destino: { ...RAZAO, relida: null } })];
    abrir();
    expect((await linha("CFOP")).a).toHaveTextContent(/^Razão 22311\/2025, 1\.034 linhas$/);
});

it("erro em inglês de versão anterior: a frase é a do app, e o original fica recolhido", async () => {
    const erro_original = 'Binder Error: Referenced column "cfop" not found';
    servidor.runs = [copia({ ...FALHOU, erro: "O app encontrou um erro ao copiar as colunas. Inicie de novo.", erro_original })];
    const { usuario } = abrir();
    await linha("O app encontrou um erro ao copiar as colunas.");
    expect(screen.getByText(erro_original)).not.toBeVisible();
    await usuario.click(screen.getByText("Detalhe técnico"));
    expect(screen.getByText(erro_original)).toBeVisible();
});

// ---------------------------------------------------------------- menu e XLSX

it.each<[string, Partial<AtribuicaoRun>, string[]]>([
    ["pronta", {}, ["Abrir", "Baixar XLSX", "Excluir atribuição"]],
    ["por iniciar", POR_INICIAR, ["Abrir", "Excluir atribuição"]],
    ["que falhou", FALHOU, ["Abrir", "Excluir atribuição"]],
    ["na fila", NA_FILA, ["Abrir", "Excluir atribuiçãoEspere a cópia terminar"]],
    ["rodando", RODANDO, ["Abrir", "Excluir atribuiçãoEspere a cópia terminar"]],
])("o menu da %s", async (_, campos, itens) => {
    servidor.runs = [copia(campos)];
    const { usuario } = abrir();
    expect(await abrirMenu(usuario)).toEqual(itens);
});

it("rodando, Excluir pode ser lido pelo teclado e não faz nada", async () => {
    servidor.runs = [copia(RODANDO)];
    const { usuario } = abrir();
    await abrirMenu(usuario);
    const item = screen.getByRole("menuitem", { name: /^Excluir/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    await usuario.keyboard("{End}{Enter}");
    expect(item).toHaveFocus();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("Abrir leva ao resultado", async () => {
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Abrir");
    expect(endereco()).toBe("/atribuicoes/1");
});

it("Baixar XLSX com a planilha pronta baixa uma vez", async () => {
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Baixar XLSX");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("XLSX de CFOP e Situação baixado", { description: "atribuicao_1.xlsx" }));
    expect(downloadExportFile).toHaveBeenCalledTimes(1);
    expect(getRun).not.toHaveBeenCalled();
});

it("sem a planilha, ela é gerada: a linha diz, e o arquivo baixa sozinho, uma vez", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getExportStatus).mockResolvedValue(resposta({ status: "processing" }));
    mudar(1, { export_status: "PENDING" });
    vi.mocked(listRuns).mockResolvedValueOnce(resposta({ page: 1, pageSize: 20, total: 1, totalPages: 1, data: [copia()], porSituacao: { DONE: 1 } }));
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Baixar XLSX");
    await linha("Gerando o XLSX");
    // Enquanto isso, o menu não gera outra.
    expect(await abrirMenu(usuario)).toEqual(["Abrir", "Baixar XLSXJá está sendo gerado", "Excluir atribuição"]);
    await usuario.keyboard("{Escape}");
    await passar(4000);
    expect(downloadExportFile).not.toHaveBeenCalled();
    mudar(1, { export_status: "READY" });
    await passar(2000);
    await waitFor(() => expect(downloadExportFile).toHaveBeenCalledTimes(1));
    expect((await linha("CFOP")).espinha).not.toHaveTextContent("Gerando o XLSX");
    await passar(10_000);
    expect(downloadExportFile).toHaveBeenCalledTimes(1);
    expect(getExportStatus).toHaveBeenCalledTimes(1);
});

it("se a planilha falhar, a linha diz por quê, e Tentar de novo pede outra", async () => {
    vi.mocked(getExportStatus).mockResolvedValueOnce(resposta({ status: "processing" }));
    mudar(1, { export_status: "FAILED", export_erro: "Não há espaço no disco." });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Baixar XLSX");
    await passar(2000);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível baixar o XLSX: Não há espaço no disco.");
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(downloadExportFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "CFOP e Situação" })).toHaveFocus();
});

it("quem saiu da tela não recebe a planilha depois; quem volta vê que ela ainda é gerada", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getExportStatus).mockResolvedValue(resposta({ status: "processing" }));
    const { usuario, sair } = abrir();
    await abrirMenu(usuario);
    mudar(1, { export_status: "RUNNING" });
    await escolher(usuario, "Baixar XLSX");
    await linha("Gerando o XLSX");
    sair();
    await passar(2000);
    abrir();
    await linha("Gerando o XLSX");
    mudar(1, { export_status: "READY" });
    await passar(4000);
    expect((await linha("CFOP")).espinha).not.toHaveTextContent("Gerando");
    expect(downloadExportFile).not.toHaveBeenCalled();
});

it("sair da tela no meio de uma consulta do XLSX encerra as consultas", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getExportStatus).mockResolvedValue(resposta({ status: "processing" }));
    let responder!: () => void;
    const { usuario, sair } = abrir();
    await abrirMenu(usuario);
    vi.mocked(getRun).mockReturnValueOnce(new Promise((ok) => (responder = () => ok(resposta(copia({ export_status: "RUNNING" }))))));
    // Se perguntar de novo, acaba: um teste que falha não pode ficar preso.
    vi.mocked(getRun).mockResolvedValue(resposta(copia({ export_status: "FAILED" })));
    await escolher(usuario, "Baixar XLSX");
    await passar(2000);
    expect(getRun).toHaveBeenCalledTimes(1);
    sair();
    responder();
    await passar(4000);
    expect(getRun).toHaveBeenCalledTimes(1);
});

// ---------------------------------------------------------------- filtro e páginas

const DE_TODAS = () => [
    copia({ id: 6, nome: "Seis", ...POR_INICIAR }),
    copia({ id: 5, nome: "Cinco", ...FALHOU }),
    copia({ id: 4, nome: "Quatro" }),
    copia({ id: 3, nome: "Três" }),
];

it("filtro por situação, com quantas há em cada uma, guardado no endereço", async () => {
    servidor.runs = DE_TODAS();
    const { usuario } = abrir();
    await linha("Seis");
    const filtro = screen.getByRole("group", { name: "Situação" });
    expect(within(filtro).getAllByRole("button").map((b) => b.textContent)).toEqual([
        "Todas 4", "Por iniciar 1", "Na fila 0", "Rodando 0", "Prontas 2", "Falharam 1",
    ]);
    await usuario.click(within(filtro).getByRole("button", { name: "Falharam 1" }));
    await waitFor(() => expect(screen.queryByText("Seis")).not.toBeInTheDocument());
    await linha("Cinco");
    expect(endereco()).toBe("/atribuicoes?situacao=falharam");
    expect(within(filtro).getByRole("button", { pressed: true })).toHaveTextContent("Falharam 1");
    expect(within(filtro).getByRole("button", { name: "Todas 4" })).toBeInTheDocument();
});

it("filtro que não deixa nada diz isso, e se limpa", async () => {
    servidor.runs = DE_TODAS();
    const { usuario } = abrir("/atribuicoes?situacao=rodando");
    expect(await screen.findByText("Nenhuma atribuição rodando.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Limpar filtro" }));
    await linha("Seis");
    expect(endereco()).toBe("/atribuicoes");
    expect(screen.getByRole("button", { name: "Todas 4" })).toHaveFocus();
});

it("situação que não existe no endereço vale como todas", async () => {
    abrir("/atribuicoes?situacao=xis");
    await linha("CFOP");
    expect(screen.getByRole("button", { pressed: true })).toHaveTextContent("Todas 1");
});

it("com o filtro, a que muda de situação sai da lista e o foco vai para a vizinha", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia({ id: 2, nome: "Dois", ...NA_FILA }), copia({ id: 1, nome: "Um", ...NA_FILA })];
    abrir("/atribuicoes?situacao=na-fila");
    const { espinha } = await linha("Um");
    act(() => within(espinha).getByRole("link").focus());
    mudar(1, RODANDO);
    await passar(2000);
    await waitFor(() => expect(screen.queryByText("Um")).not.toBeInTheDocument());
    expect(within((await linha("Dois")).espinha).getByRole("link")).toHaveFocus();
});

it("todas estão ao alcance: 20 por vez, e o foco vai para a primeira que chegou", async () => {
    servidor.runs = Array.from({ length: 45 }, (_, i) => copia({ id: 45 - i, nome: `Cópia ${45 - i}` }));
    const { usuario } = abrir();
    await linha("Cópia 26");
    expect(screen.queryByText("Cópia 25")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Mostrar mais antigas" }));
    expect(within((await linha("Cópia 25")).espinha).getByRole("link")).toHaveFocus();
    await usuario.click(screen.getByRole("button", { name: "Mostrar mais antigas" }));
    await linha("Cópia 1");
    expect(screen.queryByRole("button", { name: "Mostrar mais antigas" })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- acompanhar

it("pergunta sozinha enquanto algo roda, anuncia o fim, e o menu aberto e o foco ficam", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia({ id: 2, nome: "Dois", ...RODANDO }), copia({ nome: "Um" })];
    const { usuario } = abrir();
    await linha("Procurando o par");
    expect(anuncio()).toBe("");
    await abrirMenu(usuario, "Um");
    const item = screen.getByRole("menuitem", { name: "Baixar XLSX" });
    await usuario.keyboard("{ArrowDown}{ArrowDown}");
    mudar(2, copia({ id: 2, nome: "Dois" }));
    await passar(2000);
    await waitFor(() => expect(anuncio()).toBe("Dois terminou. Achou par para 901 de 1.034 linhas"));
    expect(item).toHaveFocus();
    const paradas = vi.mocked(listRuns).mock.calls.length;
    await passar(20_000);
    expect(listRuns).toHaveBeenCalledTimes(paradas);
});

it("anuncia a que falhou", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia(RODANDO)];
    abrir();
    await linha("Procurando o par");
    mudar(1, FALHOU);
    await passar(2000);
    await waitFor(() => expect(anuncio()).toBe("CFOP e Situação não rodou"));
});

it.each<[string, string, string]>([
    ["na que ela sai", "rodando", "Um"],
    ["na que ela entra", "prontas", "Outra"],
    ["em que ela não aparece", "falharam", "Falha"],
])("com o filtro %s, o fim também é anunciado, uma vez", async (_, situacao, naTela) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Longe das 20 mais novas: a que roda pode ser uma antiga.
    const novas = Array.from({ length: 25 }, (_, i) => copia({ id: 100 - i, nome: `Nova ${i}`, ...POR_INICIAR }));
    servidor.runs = [...novas, copia({ id: 3, nome: "Outra" }), copia({ id: 2, nome: "Falha", ...FALHOU }), copia({ nome: "Um", ...RODANDO })];
    abrir(`/atribuicoes?situacao=${situacao}`);
    await linha(naTela);
    await passar(2000);
    expect(anuncio()).toBe("");
    mudar(1, copia({ nome: "Um" }));
    await passar(4000);
    await waitFor(() => expect(anuncio()).toBe("Um terminou. Achou par para 901 de 1.034 linhas"));
    const paradas = vi.mocked(listRuns).mock.calls.length;
    await passar(20_000);
    expect(listRuns).toHaveBeenCalledTimes(paradas);
    expect(getRun).toHaveBeenCalledTimes(1);
});

const filtrar = async (usuario: Usuario, nome: RegExp) => {
    await usuario.click(screen.getByRole("button", { name: nome }));
    await passar(3000);
};
/** Tudo que foi dito em voz alta, na ordem. */
const ouvir = () => {
    const ditos: string[] = [];
    const regiao = screen.getAllByRole("status")[0];
    new MutationObserver(() => ditos.push(regiao.textContent!)).observe(regiao, { childList: true, characterData: true, subtree: true });
    return ditos;
};
const FIM = "Um terminou. Achou par para 901 de 1.034 linhas";

it.each<[string, string, RegExp[], RegExp[]]>([
    ["de Prontas", "prontas", [/^Todas/], [/^Prontas/, /^Todas/, /^Prontas/, /^Todas/]],
    ["de Rodando", "rodando", [/^Todas/], [/^Prontas/, /^Todas/, /^Prontas/]],
    ["de Todas, e termina com o filtro", "", [/^Prontas/], [/^Todas/, /^Prontas/, /^Todas/]],
    ["de Todas, e termina na volta", "", [/^Prontas/, /^Todas/], [/^Prontas/, /^Todas/]],
])("trocar de filtro não repete o fim: %s", async (_, situacao, antes, depois) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia({ id: 2, nome: "Dois" }), copia({ nome: "Um", ...RODANDO })];
    const { usuario } = abrir(`/atribuicoes?situacao=${situacao}`);
    await linha(situacao === "prontas" ? "Dois" : "Um");
    await passar(2000);
    for (const filtro of antes) await filtrar(usuario, filtro);
    const ditos = ouvir();
    mudar(1, copia({ nome: "Um" }));
    await passar(4000);
    expect(anuncio()).toBe(FIM);
    for (const filtro of depois) await filtrar(usuario, filtro);
    expect(ditos).toEqual([FIM]);
});

it("a antiga que rodava com o filtro é anunciada em Todas, onde ainda não aparece", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const novas = Array.from({ length: 25 }, (_, i) => copia({ id: 100 - i, nome: `Nova ${i}` }));
    servidor.runs = [...novas, copia({ nome: "Um", ...RODANDO })];
    const { usuario } = abrir("/atribuicoes?situacao=prontas");
    await linha("Nova 3");
    await passar(2000);
    await filtrar(usuario, /^Todas/);
    mudar(1, copia({ nome: "Um" }));
    await passar(4000);
    expect(anuncio()).toBe(FIM);
});

it("a que falhou e foi iniciada de novo só é anunciada quando falha de novo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia({ nome: "Um", ...RODANDO })];
    const { usuario } = abrir();
    await linha("Um");
    const ditos = ouvir();
    mudar(1, FALHOU);
    await passar(4000);
    expect(ditos).toEqual(["Um não rodou"]);
    await filtrar(usuario, /^Falharam/);
    mudar(1, { ...RODANDO, erro: null });
    await filtrar(usuario, /^Rodando/);
    // O guardado de Todas e o de Falharam ainda a dão como falha: são de antes.
    await filtrar(usuario, /^Todas/);
    await filtrar(usuario, /^Falharam/);
    expect(ditos).toHaveLength(1);
    mudar(1, FALHOU);
    await passar(4000);
    await filtrar(usuario, /^Todas/);
    expect(ditos).toEqual(["Um não rodou", "Um não rodou"]);
});

it("com filtro, a excluída em outra janela enquanto rodava não é anunciada, nem procurada para sempre", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia({ id: 2, nome: "Dois" }), copia({ nome: "Um", ...RODANDO })];
    vi.mocked(getRun).mockRejectedValue(recusa(404));
    abrir("/atribuicoes?situacao=prontas");
    await linha("Dois");
    await passar(2000);
    servidor.runs = [copia({ id: 2, nome: "Dois" })];
    await passar(10_000);
    expect(getRun).toHaveBeenCalledTimes(1);
    expect(anuncio()).toBe("");
});

// ---------------------------------------------------------------- excluir

it.each<[string, Partial<AtribuicaoRun>, string]>([
    ["que gravou na base", {}, "Apaga o resultado e o XLSX. O que foi copiado para a base contábil Razão 223, 11/2025 continua nela."],
    ["que não gravou", { update_original_base: false }, "Apaga o resultado e o XLSX. As bases continuam como estão."],
    ["que gravou numa base relida", { base_destino: { ...RAZAO, relida: true } }, "Apaga o resultado e o XLSX. As bases continuam como estão."],
    [
        "que talvez tenha gravado numa base relida",
        { base_destino: { ...RAZAO, relida: null } },
        "Apaga o resultado e o XLSX. A base contábil Razão 223, 11/2025 continua como está.",
    ],
    ["que gravou numa base excluída", { base_destino: { ...RAZAO, excluida: true } }, "Apaga o resultado e o XLSX. As bases continuam como estão."],
    ["por iniciar", POR_INICIAR, "Apaga a atribuição. As bases e as chaves continuam como estão."],
    ["que falhou", FALHOU, "Apaga a atribuição. As bases e as chaves continuam como estão."],
])("excluir a %s diz o que vai e o que fica", async (_, campos, dito) => {
    servidor.runs = [copia(campos)];
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Excluir atribuição");
    const dialogo = await screen.findByRole("alertdialog", { name: "Excluir CFOP e Situação?" });
    expect(dialogo).toHaveTextContent(dito);
    expect(within(dialogo).getByRole("button", { name: "Manter" })).toHaveFocus();
});

it("excluir: a linha sai e o foco vai para a vizinha", async () => {
    servidor.runs = [copia({ id: 3, nome: "Três" }), copia({ id: 2, nome: "Dois" }), copia({ id: 1, nome: "Um" })];
    const { usuario } = abrir();
    await abrirMenu(usuario, "Dois");
    await escolher(usuario, "Excluir atribuição");
    await usuario.click(await screen.findByRole("button", { name: "Excluir atribuição" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(deleteRun).toHaveBeenCalledWith(2);
    expect(screen.queryByText("Dois")).not.toBeInTheDocument();
    await waitFor(() => expect(within(screen.getAllByRole("row")[2]).getByRole("link")).toHaveFocus());
    expect(toast.success).toHaveBeenCalledWith("Atribuição excluída");
});

it("excluir a única: a tela de vazia aparece, com o foco em Nova atribuição", async () => {
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Excluir atribuição");
    await usuario.click(await screen.findByRole("button", { name: "Excluir atribuição" }));
    await linha("Nenhuma atribuição ainda");
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Nova atribuição" })[0]).toHaveFocus());
});

it("se não deu para excluir, o diálogo diz por quê; se o arquivo ficou, o aviso diz", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // o diálogo registra a falha
    vi.mocked(deleteRun).mockRejectedValueOnce(recusa(409, "Esta atribuição está na fila ou rodando."));
    const { usuario } = abrir();
    await abrirMenu(usuario);
    await escolher(usuario, "Excluir atribuição");
    await usuario.click(await screen.findByRole("button", { name: "Excluir atribuição" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível excluir: Esta atribuição está na fila ou rodando.");
    vi.mocked(deleteRun).mockResolvedValueOnce(resposta({ success: true, failedFiles: 1 }));
    await usuario.click(screen.getByRole("button", { name: "Excluir atribuição" }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("Atribuição excluída, mas o XLSX ficou", expect.anything()));
});

// ---------------------------------------------------------------- vazia, falha e carregamento

it("sem atribuição e sem base: para que serve, e o lugar de cada arquivo", async () => {
    servidor = { runs: [], bases: [] };
    const { usuario } = abrir();
    await screen.findByRole("heading", { level: 2, name: "Depois disso" });
    expect(screen.getByText(/copia/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Nova atribuição" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Situação" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: /^Solte o arquivo fiscal/ }));
    expect(endereco()).toBe("/bases/new?lado=FISCAL");
});

it("sem atribuição, com as duas bases: para que serve, e Nova atribuição", async () => {
    servidor.runs = [];
    abrir();
    const { espinha } = await linha("Nenhuma atribuição ainda");
    expect(within(espinha).getByRole("link", { name: "Nova atribuição" })).toHaveAttribute("href", "/atribuicoes/new");
});

it("sem atribuição e só com bases contábeis: o próximo passo é importar a fiscal", async () => {
    servidor = { runs: [], bases: [RAZAO] };
    const { usuario } = abrir();
    const { b, espinha } = await linha("Falta uma base fiscal");
    expect(within(espinha).queryByRole("link", { name: "Nova atribuição" })).not.toBeInTheDocument();
    await usuario.click(within(b).getByRole("button", { name: "Importar base fiscal" }));
    expect(endereco()).toBe("/bases/new?lado=FISCAL");
});

it("enquanto carrega, não diz que está vazia", async () => {
    vi.mocked(listRuns).mockReturnValue(new Promise(() => {}));
    abrir();
    expect(screen.getByRole("table", { name: "Atribuições" })).toHaveAttribute("aria-busy", "true");
    await waitFor(() => expect(fetchBases).toHaveBeenCalled());
    expect(screen.queryByText(/Nenhuma atribuição/)).not.toBeInTheDocument();
});

it("se a lista não vier, a tela diz e oferece tentar de novo", async () => {
    vi.mocked(listRuns).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await linha("CFOP");
});

it("se uma atualização falhar, a lista fica, e a tela diz", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.runs = [copia(RODANDO)];
    abrir();
    await linha("Procurando o par");
    vi.mocked(listRuns).mockRejectedValueOnce(recusa(500));
    await passar(2000);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível atualizar a lista.");
    await linha("CFOP");
});
