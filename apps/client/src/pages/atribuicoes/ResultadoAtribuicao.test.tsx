import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { downloadFromResponse } from "@/lib/download";
import {
    deleteRun, downloadExportFile, getExportStatus, getResults, getRun, startRun,
    type AtribuicaoRun, type BaseDaAtribuicao, type ResultadoDaAtribuicao,
} from "@/services/atribuicaoService";
import { fetchAvisos } from "@/services/avisosService";
import { fetchBases } from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import ResultadoAtribuicao from "./ResultadoAtribuicao";

vi.mock("@/lib/download");
vi.mock("@/services/atribuicaoService", async (original) => ({
    ...(await original<object>()),
    deleteRun: vi.fn(), downloadExportFile: vi.fn(), getExportStatus: vi.fn(), getResults: vi.fn(), getRun: vi.fn(), startRun: vi.fn(),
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
const FEITA: AtribuicaoRun = {
    id: 1, nome: null, status: "DONE", mode_write: "OVERWRITE", base_origem_id: 2, base_destino_id: 1, base_origem: LIVRO, base_destino: RAZAO,
    selected_columns: ["cfop", "total"], colunas: [{ nome: "cfop", titulo: "CFOP" }, { nome: "total", titulo: "Total da nota" }],
    update_original_base: true, linhas: 120, total_destino: 1034, export_status: null, created_at: "2026-12-23 12:00:00", updated_at: "2026-12-23 12:00:00",
    keys: [
        { id: 1, keys_pair_id: 7, key_identifier: "CHAVE_1", ordem: 0, nome: "Nota e valor" },
        { id: 2, keys_pair_id: 8, key_identifier: "CHAVE_2", ordem: 1, nome: "Só a nota" },
    ],
};
const POR_INICIAR: Partial<AtribuicaoRun> = { status: "CREATED", linhas: null, total_destino: null };
const RODANDO: Partial<AtribuicaoRun> = { ...POR_INICIAR, status: "RUNNING", pipeline_stage: "casando" };

let run: AtribuicaoRun | null;
let semTabela: boolean;
const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, error: string) => Object.assign(new Error("recusado"), { response: { status, data: { error } } });
const sumiu = () => recusa(404, "Esta atribuição não existe mais.");

const VAZIO: ResultadoDaAtribuicao = { page: 1, pageSize: 50, total: 0, totalPages: 0, data: [], columns: [], colunas: [], monetarias: [], numeros: {} };
const COLUNAS: ResultadoDaAtribuicao["colunas"] = [
    { nome: "cfop", titulo: "CFOP", tipo: "copiada" }, { nome: "total", titulo: "Total da nota", tipo: "copiada" },
    { nome: "CHAVE_1", titulo: "Chave_01", tipo: "chave" }, { nome: "CHAVE_2", titulo: "Chave_02", tipo: "chave" },
    { nome: "dest_row_id", titulo: "Linha na base", tipo: "linha" }, { nome: "orig_row_id", titulo: "Linha na origem", tipo: "linha" }, { nome: "matched_key", titulo: "Casou por", tipo: "linha" },
];

beforeEach(() => {
    vi.resetAllMocks();
    run = FEITA;
    semTabela = false;
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockResolvedValue(resposta({ data: [] }));
    vi.mocked(fetchAvisos).mockResolvedValue([]);
    vi.mocked(getRun).mockImplementation(async () => {
        if (!run) throw sumiu();
        return resposta(run);
    });
    vi.mocked(getResults).mockImplementation(async (_id, page = 1, pageSize = 50, search) => {
        if (!run) throw sumiu();
        if (semTabela) return resposta({ ...VAZIO, page });
        const total = search === "zzz" ? 0 : search ? 1 : run.linhas!;
        const primeira = (page - 1) * pageSize;
        const data = Array.from({ length: Math.max(0, Math.min(pageSize, total - primeira)) }, (_, i) => ({
            dest_row_id: primeira + i, orig_row_id: primeira + i + 500, matched_key: i ? "CHAVE_2" : "CHAVE_1", cfop: `1${primeira + i}`, total: "1234.5", CHAVE_1: i ? null : "77_1234,5", CHAVE_2: "77",
        }));
        return resposta({ ...VAZIO, page, pageSize, total, totalPages: Math.ceil(total / pageSize), data, colunas: COLUNAS, monetarias: ["total"], numeros: { total: data.map(() => 1234.5) } });
    });
    vi.mocked(startRun).mockImplementation(async () => {
        run = { ...run!, status: "PENDING" };
        return resposta({});
    });
    vi.mocked(deleteRun).mockImplementation(async () => {
        run = null;
        return resposta({ failedFiles: 0 });
    });
    vi.mocked(getExportStatus).mockResolvedValue(resposta({ status: "ready" }));
    vi.mocked(downloadExportFile).mockResolvedValue(resposta("xlsx"));
    vi.mocked(downloadFromResponse).mockReturnValue("atribuicao_1.xlsx");
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function Endereco() {
    const { pathname, search, state } = useLocation();
    const navegar = useNavigate();
    return (
        <>
            <p data-testid="endereco">{pathname + search}</p>
            <p data-testid="estado">{JSON.stringify(state)}</p>
            <button onClick={() => navegar(-1)}>Voltar do navegador</button>
        </>
    );
}
const endereco = () => screen.getByTestId("endereco").textContent;

function abrir(onde = "/atribuicoes/1", state: unknown = null) {
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } })}>
            <MemoryRouter initialEntries={["/atribuicoes?situacao=falhou", { pathname: onde.split("?")[0], search: onde.split("?")[1] ?? "", state }]}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="atribuicoes/new" element={<p>Nova</p>} />
                        <Route path="atribuicoes/:id" element={<ResultadoAtribuicao />} />
                        <Route path="*" element={<p>Outra tela</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {});
}
type Usuario = ReturnType<typeof userEvent.setup>;
const tabela = () => screen.findByRole("table", { name: "Resultado" });
const linhas = async () => within(await tabela()).getAllByRole("row").slice(1).map((l) => within(l).getAllByRole("cell").map((c) => c.textContent));
const cabecalho = () => screen.getByRole("heading", { level: 1 }).closest("header");
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const noMenu = async (usuario: Usuario, item: string) => {
    await usuario.click(screen.getByRole("button", { name: "Mais ações" }));
    await usuario.click(await screen.findByRole("menuitem", { name: item }));
};

// ---------------------------------------------------------------- a tabela

it("mostra as copiadas, depois as chaves e as linhas, por título, e nunca o nome interno", async () => {
    abrir();
    expect(within(await tabela()).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
        "CFOP", "Total da nota", "Chave Nota e valor", "Chave Só a nota", "Linha na contábil", "Linha na fiscal", "Casou por",
    ]);
    const [primeira, segunda] = await linhas();
    expect(primeira).toEqual(["10", "1.234,50", "77_1234,5", "77", "1", "501", "Nota e valor"]);
    expect(segunda.at(-1)).toBe("Só a nota");
    expect(document.body).not.toHaveTextContent(/dest_row_id|CHAVE_/);
});

it("a chave que foi excluída e não deixou o nome aparece pelo lugar dela", async () => {
    run = { ...FEITA, keys: FEITA.keys!.map((k) => ({ ...k, nome: null })) };
    abrir();
    expect((await linhas())[1].at(-1)).toBe("2ª chave");
});

it("o cabeçalho diz de onde para onde, quantas acharam par e se gravou na base", async () => {
    abrir();
    await tabela();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("CFOP e Total da nota");
    expect(cabecalho()).toHaveTextContent("Da fiscal Livro de Entradas, 11/2025, para a contábil Razão 223, 11/2025.");
    expect(cabecalho()).toHaveTextContent("Achou par para 120 de 1.034 linhas. Gravada na base contábil.");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("As outras 914 linhas da contábil não acharam par e não aparecem aqui.");
});

it.each([
    [{ update_original_base: false }, "Só no resultado: a base contábil não mudou."],
    [{ base_destino: { ...RAZAO, relida: true } }, "Gravada na base contábil, que foi lida de novo depois: a cópia não está mais nela."],
    [{ base_destino: { ...RAZAO, relida: null } }, "Gravada na base contábil."],
    [{ base_destino: { ...RAZAO, excluida: true } }, "A base contábil foi excluída depois."],
])("diz o que é da base agora: %j", async (campos, frase) => {
    run = { ...FEITA, ...campos };
    abrir();
    await tabela();
    expect(cabecalho()).toHaveTextContent(frase);
});

it("busca pelo servidor, volta para a primeira página, e fica no endereço", async () => {
    const usuario = abrir("/atribuicoes/1?p=2");
    expect((await linhas())[0][0]).toBe("150");
    await usuario.type(screen.getByRole("searchbox", { name: "Buscar linha" }), "77{Enter}");
    await waitFor(() => expect(getResults).toHaveBeenLastCalledWith(1, 1, 50, "77"));
    expect(endereco()).toBe("/atribuicoes/1?q=77");
    await waitFor(async () => expect(await linhas()).toHaveLength(1));
    await usuario.clear(screen.getByRole("searchbox", { name: "Buscar linha" }));
    await usuario.type(screen.getByRole("searchbox", { name: "Buscar linha" }), "zzz{Enter}");
    expect(await screen.findByText("Nenhuma linha com “zzz”.")).toBeVisible();
    await usuario.click(screen.getAllByRole("button", { name: "Limpar busca" }).at(-1)!);
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/1"));
});

it("anda pelas páginas, e a que passa do fim vira a última", async () => {
    const usuario = abrir("/atribuicoes/1?p=9");
    expect(await screen.findByText("101 a 120 de 120")).toBeVisible();
    expect(endereco()).toBe("/atribuicoes/1?p=3");
    await usuario.click(screen.getByRole("button", { name: "Página anterior" }));
    expect(await screen.findByText("51 a 100 de 120")).toBeVisible();
});

// ---------------------------------------------------------------- XLSX

it("Baixar XLSX gera se não há e baixa uma vez só", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getExportStatus).mockImplementation(async () => {
        run = { ...run!, export_status: "PENDING" };
        return resposta({ status: "processing" });
    });
    const usuario = abrir();
    await tabela();
    await usuario.dblClick(screen.getByRole("button", { name: "Baixar XLSX" }));
    expect(await screen.findByText("Gerando o XLSX")).toBeVisible();
    run = { ...run!, export_status: "READY" };
    await passar(2500);
    await waitFor(() => expect(downloadExportFile).toHaveBeenCalledTimes(1));
    expect(getExportStatus).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText("Gerando o XLSX")).toBeNull());
});

it("um XLSX que falhou diz por quê e não pede outro sozinho", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getExportStatus).mockImplementation(async () => {
        run = { ...run!, export_status: "FAILED", export_erro: "Sem espaço no disco." };
        return resposta({ status: "processing" });
    });
    const usuario = abrir();
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Baixar XLSX" }));
    await passar(2500);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível baixar o XLSX: Sem espaço no disco.");
    await passar(10_000);
    expect(getExportStatus).toHaveBeenCalledTimes(1);
    expect(downloadExportFile).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- painéis e menu

it("os detalhes dizem o que ela usou", async () => {
    const usuario = abrir();
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Detalhes da cópia" }));
    const painel = await screen.findByRole("dialog", { name: "Detalhes da cópia" });
    const fatos = Object.fromEntries(within(painel).getAllByRole("term").map((t) => [t.textContent, [...t.parentElement!.querySelectorAll("dd")].map((d) => d.textContent)]));
    expect(fatos).toMatchObject({
        "Colunas copiadas": ["CFOP", "Total da nota"],
        Origem: ["Fiscal: Livro de Entradas, 11/2025, 1.024 linhas"],
        Destino: ["Contábil: Razão 223, 11/2025, 1.034 linhas"],
        Chaves: ["1ª Nota e valor", "2ª Só a nota"],
        "Se a célula já tem valor": ["Trocar pelo da origem"],
        "Onde grava": ["Na base contábil e no resultado"],
    });
});

it("os avisos abrem no painel", async () => {
    vi.mocked(fetchAvisos).mockResolvedValue([{ id: 1, codigo: "SEM_CORRESPONDENCIA", severidade: "alerta", mensagem: "914 linhas sem par.", quantidade: 914, exemplos: [] }] as never);
    const usuario = abrir();
    await usuario.click(await screen.findByRole("button", { name: "1 aviso" }));
    expect(await screen.findByRole("dialog", { name: "Avisos" })).toHaveTextContent("914 linhas sem par.");
});

it("excluir volta para a lista, sem dizer que ela não existe mais", async () => {
    const usuario = abrir("/atribuicoes/1", { daLista: true });
    await tabela();
    await noMenu(usuario, "Excluir atribuição");
    await usuario.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Excluir atribuição" }));
    await waitFor(() => expect(endereco()).toBe("/atribuicoes?situacao=falhou"));
    expect(screen.queryByText("Esta atribuição não existe mais")).toBeNull();
});

it.each([
    [{ daLista: true }, "/atribuicoes?situacao=falhou"],
    [null, "/atribuicoes"],
])("Voltar vai para a lista, com o filtro se veio dela: %j", async (state, onde) => {
    const usuario = abrir("/atribuicoes/1", state);
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Voltar" }));
    expect(endereco()).toBe(onde);
});

it("depois de buscar e trocar de página, Voltar ainda é para a lista com o filtro", async () => {
    const usuario = abrir("/atribuicoes/1", { daLista: true });
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Próxima página" }));
    await usuario.type(screen.getByRole("searchbox", { name: "Buscar linha" }), "77{Enter}");
    expect(endereco()).toBe("/atribuicoes/1?q=77");
    await usuario.click(screen.getByRole("button", { name: "Voltar" }));
    expect(endereco()).toBe("/atribuicoes?situacao=falhou");
});

// ---------------------------------------------------------------- sem resultado

it("a que não rodou oferece Iniciar, com por que não começou, e o app acompanha a base que ela muda", async () => {
    run = { ...FEITA, ...POR_INICIAR };
    const usuario = abrir("/atribuicoes/1", { falhaAoIniciar: "A cópia não começou: banco ocupado" });
    expect(await screen.findByText("Ainda não rodou")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("A cópia não começou: banco ocupado");
    expect(getResults).not.toHaveBeenCalled();
    const antes = vi.mocked(fetchBases).mock.calls.length;
    await usuario.dblClick(screen.getByRole("button", { name: /^Iniciar/ }));
    expect(await screen.findByText(/^Na fila/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchBases).mock.calls.length).toBeGreaterThan(antes);
});

it("rodando, diz a etapa, e vira a tabela sozinha quando termina", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    run = { ...FEITA, ...RODANDO };
    abrir();
    expect(await screen.findByText("Procurando o par de cada linha")).toBeVisible();
    run = { ...run, pipeline_stage: "gravando" };
    await passar(2100);
    expect(await screen.findByText("Gravando na base contábil")).toBeVisible();
    run = { ...FEITA, updated_at: "2026-12-23 12:01:00" };
    await passar(2100);
    expect(await tabela()).toBeVisible();
    expect(screen.getByText("CFOP e Total da nota terminou. Achou par para 120 de 1.034 linhas")).toBeInTheDocument();
});

it("a que falhou diz por quê e deixa iniciar de novo", async () => {
    run = { ...FEITA, ...POR_INICIAR, status: "FAILED", erro: 'A base "Livro" não tem mais esta coluna: CFOP.' };
    const usuario = abrir();
    expect(await screen.findByText("Não rodou")).toBeVisible();
    expect(screen.getByText('A base "Livro" não tem mais esta coluna: CFOP.')).toBeVisible();
    await usuario.click(screen.getByRole("button", { name: /^Iniciar de novo/ }));
    expect(await screen.findByText(/^Na fila/)).toBeVisible();
});

it("com uma base excluída, a que não rodou leva a fazer outra", async () => {
    run = { ...FEITA, ...POR_INICIAR, base_origem: { ...LIVRO, excluida: true } };
    abrir();
    expect(await screen.findByText("A base fiscal foi excluída, e esta cópia não pode mais rodar.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Nova atribuição" })).toHaveAttribute("href", "/atribuicoes/new");
    expect(screen.queryByRole("button", { name: /^Iniciar/ })).toBeNull();
});

it("sem nenhum par, diz isso no lugar da tabela e o que conferir", async () => {
    run = { ...FEITA, linhas: 0 };
    abrir();
    expect(await screen.findByRole("heading", { name: "Nenhuma linha achou par" })).toBeVisible();
    expect(screen.getByText(/Nota e valor e Só a nota/)).toBeVisible();
    expect(cabecalho()).not.toHaveTextContent("Gravada");
    expect(screen.queryByRole("table")).toBeNull();
});

it.each([
    [["situacao"], {}, "Nenhum valor foi copiado, mas a base contábil ganhou uma coluna vazia: Situação."],
    [["cfop", "situacao"], {}, "Nenhum valor foi copiado, mas a base contábil ganhou 2 colunas vazias: CFOP e Situação."],
    [["situacao"], { relida: true }, "Nada foi copiado."],
    [[], {}, "Nada foi copiado."],
    [null, {}, "Nada foi copiado."],
])("sem nenhum par, diz as colunas que a base ganhou, se ganhou: %j %j", async (colunas_criadas, destino, dito) => {
    run = { ...FEITA, linhas: 0, colunas_criadas, base_destino: { ...RAZAO, ...destino }, colunas: [{ nome: "cfop", titulo: "CFOP" }, { nome: "situacao", titulo: "Situação" }] };
    abrir();
    expect(await screen.findByText(new RegExp(`^${dito}`))).toBeVisible();
    expect(cabecalho()).not.toHaveTextContent("Nenhum problema nos dados");
});

it.each(["DONE", "FAILED"] as const)("quem iniciou e esperou continua com o foco no resultado: %s", async (status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    run = { ...FEITA, ...POR_INICIAR };
    const usuario = abrir();
    await usuario.click(await screen.findByRole("button", { name: /^Iniciar/ }));
    await screen.findByText(/^Na fila/);
    run = { ...FEITA, status, updated_at: "2026-12-23 12:01:00" };
    await passar(2100);
    if (status === "DONE") await tabela();
    else await screen.findByText("Não rodou");
    expect(document.activeElement).toHaveAccessibleName("CFOP e Total da nota");
});

it.each([
    { linhas: 0 },
    { ...POR_INICIAR, base_origem: { ...LIVRO, excluida: true } },
])("Nova atribuição, a partir do resultado, não perde a lista com o filtro", async (campos) => {
    run = { ...FEITA, ...campos };
    const usuario = abrir("/atribuicoes/1", { daLista: true });
    await usuario.click(await screen.findByRole("link", { name: "Nova atribuição" }));
    expect(endereco()).toBe("/atribuicoes/new");
    expect(screen.getByTestId("estado")).toHaveTextContent('{"daLista":true}');
    await usuario.click(screen.getByText("Voltar do navegador"));
    expect(endereco()).toBe("/atribuicoes?situacao=falhou");
});

it("se a tabela do resultado não existe mais, diz isso, e não que nada casou", async () => {
    semTabela = true;
    abrir();
    expect(await screen.findByRole("heading", { name: "O resultado não existe mais" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Baixar XLSX" })).toBeNull();
});

it.each(["/atribuicoes/77", "/atribuicoes/abc"])("um endereço que não existe leva à lista: %s", async (onde) => {
    run = null;
    abrir(onde);
    expect(await screen.findByRole("heading", { name: "Esta atribuição não existe mais" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Ir para Atribuições" })).toHaveAttribute("href", "/atribuicoes");
});

it("excluída em outra janela, ela diz isso no próximo pedido", async () => {
    const usuario = abrir();
    await tabela();
    run = null;
    await usuario.click(screen.getByRole("button", { name: "Próxima página" }));
    expect(await screen.findByRole("heading", { name: "Esta atribuição não existe mais" })).toBeVisible();
});

it("se o resultado não vem, diz e deixa tentar de novo", async () => {
    vi.mocked(getResults).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const usuario = abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await tabela()).toBeVisible();
});
