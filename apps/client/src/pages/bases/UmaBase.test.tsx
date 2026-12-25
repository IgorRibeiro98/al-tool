import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { lazy } from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { fetchAvisos, type Aviso } from "@/services/avisosService";
import {
    createDerivedColumn,
    deleteBase,
    deleteDerivedColumnJob,
    fetchBasePreview,
    fetchBases,
    getBase,
    getBaseParecida,
    getColunaValor,
    getDerivedColumnJobs,
    ingestBase,
    patchBase,
    reuseMonetaryFlags,
    setBaseColumnMonetary,
    setColunaValor,
} from "@/services/baseService";
import { fetchLicenseStatus } from "@/services/licenseService";
import UmaBase from "./UmaBase";

vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() } }));

const RAZAO: Base = {
    id: 1,
    tipo: "CONTABIL",
    nome: "Razão 223",
    periodo: "11/2025",
    periodoChave: "2025-11",
    tabela_sqlite: "base_1_v1",
    arquivo_caminho: "/dados/uploads/0123456789abcdef0123456789abcdef_razao_11.xlsx",
    header_linha_inicial: 6,
    header_coluna_inicial: 28,
    subtype: "Razão",
    coluna_valor: "valor",
    conversion_status: "READY",
    rowCount: 1034,
    aviso: null,
    ingest_status: "DONE",
    ingest_in_progress: false,
    ingest_job: { id: 1, base_id: 1, status: "DONE", updated_at: "2026-12-01 10:00:00" },
    created_at: "2026-12-01 09:59:00",
    versao: 3,
    pode_mudar: false,
};
const LIVRO: Base = {
    ...RAZAO,
    id: 2,
    tipo: "FISCAL",
    nome: "Livro de Entradas",
    subtype: "Entradas",
    ingest_job: { id: 2, base_id: 2, status: "DONE" },
};
const leitura = (status: JobStatus, erro?: string): Partial<Base> => ({
    ingest_status: status,
    ingest_in_progress: status === "PENDING" || status === "RUNNING",
    ingest_job: { id: 90, base_id: 1, status, erro },
});
const NAO_LIDA: Partial<Base> = { tabela_sqlite: null, rowCount: null, coluna_valor: null, ingest_status: null, ingest_job: null };

const coluna = (id: number, excel_name: string, sqlite_name: string, campos: Partial<BaseColumn> = {}): BaseColumn => ({
    id,
    col_index: id,
    excel_name,
    sqlite_name,
    is_monetary: 0,
    derivada: null,
    ...campos,
});
const ABS = coluna(20, "ABS", "abs_valor", { derivada: "ABS", is_monetary: 1 });
const INVERTER = coluna(21, "Inverter", "inverter_a_valor", { derivada: "INVERTER", is_monetary: 1 });

type Copia = { id: number; source_column: string; target_column: string | null; operation: string; status: JobStatus; erro?: string | null; ja_existia?: number; created_at: string };

/** O que o backend de mentira tem agora. A primeira das bases é a da tela. */
let servidor: {
    bases: Base[];
    colunas: BaseColumn[];
    linhas: Array<Record<string, string | null>>;
    numeros: Record<string, Array<number | null>>;
    copias: Copia[];
    avisos: Aviso[];
    sugestoes: string[];
};
const resposta = (data: unknown) => ({ data }) as never;
/** Tudo da mesma versão, como o servidor manda. */
const previa = (id: number) => {
    const { versao, coluna_valor, rowCount } = existe(id);
    const { colunas, linhas, numeros } = servidor;
    return { versao, coluna_valor, linhas: rowCount, colunas, columns: Object.keys(linhas[0] ?? {}), rows: linhas, numeros: { ...numeros } };
};
const recusa = (status: number, error: string) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { error } } });
const mudar = (id: number, campos: Partial<Base>) => {
    servidor.bases = servidor.bases.map((b) => (b.id === id ? { ...b, ...campos } : b));
};
const existe = (id: number) => {
    const base = servidor.bases.find((b) => b.id === id);
    if (!base) throw recusa(404, "Base not found");
    return base;
};
/** As colunas ou as linhas da base mudaram. */
const outraVersao = (id = 1, campos: Partial<Base> = {}) => mudar(id, { ...campos, versao: existe(id).versao! + 1 });
/** Grava uma coluna nova na base, com os números de `de`. Falso se ela já existia. */
const gravar = (nova: BaseColumn, de: string) => {
    if (servidor.colunas.some((c) => c.sqlite_name === nova.sqlite_name)) return false;
    servidor.colunas = [...servidor.colunas, nova];
    servidor.numeros[nova.sqlite_name] = servidor.numeros[de].map((n) => n && Math.abs(n));
    servidor.linhas = servidor.linhas.map((l, i) => ({ ...l, [nova.sqlite_name]: String(servidor.numeros[nova.sqlite_name][i] ?? "") }));
    return true;
};
/** Outra coluna de valor, com as ABS e Inverter dela no lugar das que havia. */
const trocarColunaDeValor = (id: number, qual: string) => {
    servidor.colunas = servidor.colunas.filter((c) => !c.derivada);
    gravar(coluna(30, "ABS", `abs_${qual}`, { derivada: "ABS", is_monetary: 1 }), qual);
    gravar(coluna(31, "Inverter", `inverter_a_${qual}`, { derivada: "INVERTER", is_monetary: 1 }), qual);
    outraVersao(id, { coluna_valor: qual });
};

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    servidor = {
        bases: [RAZAO, LIVRO],
        colunas: [
            coluna(1, "Data", "data"),
            coluna(2, "Histórico", "hist_rico"),
            coluna(3, "Valor", "valor", { is_monetary: 1 }),
            coluna(4, "ICMS", "icms"),
            ABS,
            INVERTER,
        ],
        linhas: [
            { data: "2025-11-03", hist_rico: "NF 1", valor: "-1234.5", icms: "17.5", abs_valor: "1234.5", inverter_a_valor: "-1234.5" },
            { data: "2025-11-04 10:30:00", hist_rico: null, valor: "sem valor", icms: "9.87", abs_valor: "sem valor", inverter_a_valor: null },
        ],
        numeros: { valor: [-1234.5, null], icms: [17.5, 9.87], abs_valor: [1234.5, null], inverter_a_valor: [-1234.5, null] },
        copias: [],
        avisos: [],
        sugestoes: ["valor"],
    };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases, total: servidor.bases.length }));
    vi.mocked(getBase).mockImplementation(async (id) => resposta(existe(id)));
    vi.mocked(fetchBasePreview).mockImplementation(async (id) => resposta(previa(id)));
    vi.mocked(getDerivedColumnJobs).mockImplementation(async () => resposta({ jobs: servidor.copias }));
    vi.mocked(getColunaValor).mockImplementation(async (id) => resposta({ coluna: existe(id).coluna_valor, sugestoes: servidor.sugestoes }));
    vi.mocked(getBaseParecida).mockResolvedValue(resposta({ data: null }));
    vi.mocked(fetchAvisos).mockImplementation(async (_, id) => (existe(id), servidor.avisos));
    vi.mocked(ingestBase).mockImplementation(async (id, pedido) => {
        if (existe(id).tabela_sqlite && !pedido?.reler) return resposta({ jobId: 1, status: "DONE" });
        mudar(id, leitura("PENDING"));
        return resposta({ jobId: 90, status: "PENDING" });
    });
    vi.mocked(deleteBase).mockImplementation(async (id) => {
        servidor.bases = servidor.bases.filter((b) => b.id !== id);
        return resposta({ success: true });
    });
    vi.mocked(patchBase).mockImplementation(async (id, corpo) => {
        existe(id);
        const { reference_base_id: referencia } = corpo;
        if (referencia && !servidor.bases.some((b) => b.id === referencia)) throw recusa(404, "A base escolhida não existe mais.");
        mudar(id, corpo as Partial<Base>);
        return resposta({ data: existe(id) });
    });
    vi.mocked(setBaseColumnMonetary).mockImplementation(async (id, colunaId, sim) => {
        existe(id);
        servidor.colunas = servidor.colunas.map((c) => (c.id === colunaId ? { ...c, is_monetary: sim ? 1 : 0 } : c));
        outraVersao(id);
        return resposta({ success: true, data: { ...servidor.colunas.find((c) => c.id === colunaId), versao: existe(id).versao } });
    });
    vi.mocked(setColunaValor).mockImplementation(async (id, qual) => {
        existe(id);
        trocarColunaDeValor(id, qual);
        return resposta({ data: existe(id) });
    });
    vi.mocked(createDerivedColumn).mockImplementation(async (id, de, op) => {
        existe(id);
        const nome = `${op.toLowerCase()}_${de}`;
        const nova = gravar(coluna(40, nome, nome, { is_monetary: 1 }), de);
        outraVersao(id);
        return resposta({ success: true, background: false, column: nome, rowsUpdated: 2, jaExistia: !nova });
    });
    vi.mocked(deleteDerivedColumnJob).mockImplementation(async (_, jobId) => {
        const { source_column, operation } = servidor.copias.find((c) => c.id === jobId)!;
        servidor.copias = servidor.copias.filter((c) => c.id > jobId || c.source_column !== source_column || c.operation !== operation);
        return resposta({ success: true });
    });
    vi.mocked(reuseMonetaryFlags).mockImplementation(async (_, corpo) => resposta({ success: true, details: [{ baseId: corpo.targetBaseIds![0], updated: 0 }] }));
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

function Endereco() {
    const { pathname, search } = useLocation();
    const navegar = useNavigate();
    return (
        <>
            <p data-testid="endereco">{pathname + search}</p>
            <button onClick={() => navegar("/regras")}>Ir para outra tela</button>
            <button onClick={() => navegar("/bases/1")}>Abrir a base</button>
        </>
    );
}
const endereco = () => screen.getByTestId("endereco").textContent;

const espera = (ms: number) => new Promise((passou) => setTimeout(passou, ms));

let codigoDaLista: Promise<void> | undefined;
afterEach(() => {
    codigoDaLista = undefined;
});

type Entrada = string | { pathname: string; search?: string; state?: unknown };
function montar(historico: Entrada[] = ["/bases/1"]) {
    const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
    // Como no app: o código da lista só chega depois.
    const Lista = lazy(async () => {
        await codigoDaLista;
        return { default: () => <p>A lista</p> };
    });
    render(
        <QueryClientProvider client={cache}>
            <MemoryRouter initialEntries={historico}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="bases" element={<Lista />} />
                        <Route path="bases/:id" element={<UmaBase />} />
                        <Route path="*" element={<p>Outra tela</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { usuario: userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {}), cache };
}
type Usuario = ReturnType<typeof userEvent.setup>;

const planilha = () => screen.findByRole("table", { name: "Planilha" });
/** O título da base e o que vem com ele. */
const topo = () => screen.getByRole("heading", { level: 1 }).closest("header");
async function abrir(historico?: Entrada[]) {
    const tela = montar(historico);
    await planilha();
    return tela;
}
const titulos = () => within(screen.getByRole("table", { name: "Planilha" })).getAllByRole("columnheader").map((c) => c.getAttribute("aria-label"));
/** O texto de cada célula de uma coluna. */
const celulas = (titulo: string) => {
    const onde = titulos().indexOf(titulo);
    const [, ...linhas] = within(screen.getByRole("table", { name: "Planilha" })).getAllByRole("row");
    return linhas.map((l) => within(l).getAllByRole("cell")[onde].textContent);
};
const cabecalho = (titulo: string) => screen.getByRole("columnheader", { name: titulo });
const botaoDaColuna = (titulo: string) => within(cabecalho(titulo)).getByRole("button", { name: `Ações da coluna ${titulo}` });
const menuDa = async (usuario: Usuario, titulo: string) => {
    await usuario.click(botaoDaColuna(titulo));
    return screen.findByRole("menu");
};
const escolher = async (usuario: Usuario, titulo: string, papel: "menuitem" | "menuitemradio" | "menuitemcheckbox", item: string) => {
    await usuario.click(within(await menuDa(usuario, titulo)).getByRole(papel, { name: item }));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
};
const itensDoMenu = async (usuario: Usuario, titulo: string) => {
    const menu = await menuDa(usuario, titulo);
    const itens = [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]")].map((i) => i.textContent);
    await usuario.keyboard("{Escape}");
    return itens;
};
const lista = () => screen.getByRole("list", { name: "Colunas" });
const naLista = (titulo: string) => {
    const item = within(lista())
        .getAllByRole("listitem")
        .find((li) => within(li).getAllByRole("button")[0].textContent!.startsWith(titulo));
    if (!item) throw new Error(`"${titulo}" não está na lista: ${lista().textContent}`);
    return item;
};
const menuDaBase = async (usuario: Usuario) => {
    await usuario.click(screen.getByRole("button", { name: "Mais ações" }));
    return screen.findAllByRole("menuitem");
};
const pedir = async (usuario: Usuario, item: string) => {
    await menuDaBase(usuario);
    await usuario.click(screen.getByRole("menuitem", { name: item }));
};
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Para onde a tela rolou: o título da coluna de cada vez. */
const rolagens = () => {
    const vistos: Array<string | null> = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
        if (this.matches("th")) vistos.push(this.getAttribute("aria-label"));
    });
    return vistos;
};
const pendente = <T,>() => {
    let responder!: (valor: T) => void;
    let falhar!: (erro: unknown) => void;
    const promessa = new Promise<T>((ok, erro) => ((responder = ok), (falhar = erro)));
    return { promessa, responder, falhar };
};

// ---------------------------------------------------------------- cabeçalho

it("o cabeçalho diz o lado, o período, as linhas e que os dados estão bons", async () => {
    await abrir();
    expect(screen.getByRole("heading", { level: 1, name: "Razão 223" })).toBeInTheDocument();
    expect(await screen.findByText("Nenhum problema nos dados.")).toBeInTheDocument();
    expect(topo()).toHaveTextContent("Contábil, 11/2025, 1.034 linhas. Nenhum problema nos dados.");
});

it.each([
    ["contábil", 1, "/conciliacoes/new?a=1"],
    ["fiscal", 2, "/conciliacoes/new?b=2"],
])("Conciliar esta base leva a %s para o lado dela", async (_, id, destino) => {
    await abrir([`/bases/${id}`]);
    expect(screen.getByRole("link", { name: "Conciliar esta base" })).toHaveAttribute("href", destino);
});

const aviso = (id: number, severidade: Aviso["severidade"], mensagem: string): Aviso => ({ id, codigo: "X", severidade, mensagem, quantidade: 1, exemplos: [] });

it("com avisos, o botão diz quantos são e abre o painel; o que é só informação não conta", async () => {
    servidor.avisos = [aviso(1, "erro", "Nenhuma linha importada."), aviso(2, "alerta", "8 de 20 colunas estão sem nome."), aviso(3, "info", "1.034 linha(s) importada(s).")];
    const { usuario } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "2 avisos" }));
    const painel = await screen.findByRole("dialog", { name: "Avisos" });
    expect(await within(painel).findByText("8 de 20 colunas estão sem nome.")).toBeInTheDocument();
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "2 avisos" })).toHaveFocus());
    expect(screen.queryByText("Nenhum problema nos dados.")).not.toBeInTheDocument();
});

it("se os avisos não vêm, a tela não diz que está tudo bem", async () => {
    vi.mocked(fetchAvisos).mockRejectedValue(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    expect(await screen.findByText(/Não foi possível carregar os avisos\./, {}, { timeout: 4000 })).toBeInTheDocument();
    vi.mocked(fetchAvisos).mockResolvedValue([]);
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Nenhum problema nos dados.")).toBeInTheDocument();
});

it("o menu da base tem as ações na ordem, e a que apaga fica por último, separada", async () => {
    const { usuario } = await abrir();
    expect((await menuDaBase(usuario)).map((i) => i.textContent)).toEqual([
        "Renomear ou trocar período",
        "Detalhes do arquivo",
        "Usar formato de outra base",
        "Ler o arquivo de novo",
        "Excluir base",
    ]);
    expect(screen.getByRole("separator")).toBeInTheDocument();
});

it.each([
    ["da lista", ["/", { pathname: "/bases", search: "?nome=razao" }, { pathname: "/bases/1", state: { daLista: true } }], "/bases?nome=razao"],
    ["de outro lugar", ["/", "/bases/1"], "/bases"],
] as Array<[string, Entrada[], string]>)("Voltar, para quem veio %s", async (_, historico, destino) => {
    const { usuario } = await abrir(historico);
    await usuario.click(screen.getByRole("button", { name: "Voltar" }));
    expect(endereco()).toBe(destino);
});

// ---------------------------------------------------------------- planilha

it("mostra dinheiro, data e vazio como se leem no Excel, na ordem do arquivo", async () => {
    await abrir();
    expect(titulos()).toEqual(["Data", "Histórico", "Valor", "ICMS", "ABS", "Inverter"]);
    expect(celulas("Data")).toEqual(["03/11/2025", "04/11/2025 10:30:00"]);
    expect(celulas("Histórico")).toEqual(["NF 1", ""]);
    // O que não é número continua como veio, também na coluna de dinheiro.
    expect(celulas("Valor")).toEqual(["\u22121.234,50", "sem valor"]);
    expect(celulas("ABS")).toEqual(["1.234,50", "sem valor"]);
    // Sem a marca de dinheiro, é o que está no arquivo.
    expect(celulas("ICMS")).toEqual(["17.5", "9.87"]);
});

it("a coluna que saiu da lista da base, mas ficou na tabela, não aparece", async () => {
    servidor.linhas = servidor.linhas.map((l) => ({ ...l, abs_antiga: "1" }));
    await abrir();
    expect(titulos()).not.toContain("abs_antiga");
});

it.each([
    [1034, 50, "Primeiras 50 linhas"],
    [50, 50, "Todas as 50 linhas"],
    [12, 12, "Todas as 12 linhas"],
    [1, 1, "1 linha"],
    [0, 0, "Nenhuma linha"],
])("base com %i linhas: o rodapé diz o que está à vista", async (rowCount, quantas, texto) => {
    mudar(1, { rowCount });
    const [linha] = servidor.linhas;
    servidor.linhas = Array.from({ length: quantas }, () => linha);
    servidor.numeros = {};
    await abrir();
    expect(screen.getByText(texto)).toBeInTheDocument();
    expect(within(await planilha()).getAllByRole("row")).toHaveLength(quantas + 1);
});

it("se a planilha não vem, a tela diz por quê e deixa tentar de novo", async () => {
    vi.mocked(fetchBasePreview).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = montar();
    expect(await screen.findByRole("alert")).toHaveTextContent("O app respondeu: banco ocupado");
    expect(screen.getByRole("heading", { level: 1, name: "Razão 223" })).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await planilha();
});

// ---------------------------------------------------------------- versões da base

const SEM_VALOR: Partial<Base> = { coluna_valor: null };
const semDerivadas = () => {
    servidor.colunas = servidor.colunas.filter((c) => !c.derivada);
};
/** A pessoa volta para esta janela. */
const voltarParaAJanela = () => act(async () => void window.dispatchEvent(new Event("visibilitychange")));
/** A planilha pedida a partir de agora só chega quando o teste deixar, com o que o servidor tem nessa hora. */
const segurarPlanilha = () => {
    const chegada = pendente<void>();
    vi.mocked(fetchBasePreview).mockImplementationOnce(async (id) => (await chegada.promessa, resposta(previa(id))));
    return chegada;
};

it("quem volta depois de conciliar encontra a coluna de valor, ABS e Inverter juntas, na lista e na planilha", async () => {
    mudar(1, SEM_VALOR);
    semDerivadas();
    const { usuario } = await abrir();
    expect(titulos()).toEqual(["Data", "Histórico", "Valor", "ICMS"]);
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    trocarColunaDeValor(1, "valor");
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    await planilha();
    expect(titulos()).toEqual(["Data", "Histórico", "Valor", "ICMS", "ABS", "Inverter"]);
    expect(naLista("Valor")).toHaveTextContent(/^Valor.*valor$/);
    expect(naLista("ABS")).toHaveTextContent(/do app$/);
    expect(screen.queryByText(/^Escolha a coluna de valor/)).not.toBeInTheDocument();
});

it("mudada em outra janela, a tela fica inteira como estava até a versão nova chegar inteira", async () => {
    servidor.avisos = [aviso(1, "alerta", "A coluna de valor esperada não existe.")];
    await abrir();
    await screen.findByRole("button", { name: "1 aviso" });
    trocarColunaDeValor(1, "icms");
    mudar(1, { rowCount: 1035 });
    servidor.avisos = [];
    const chegada = segurarPlanilha();
    await voltarParaAJanela();
    await waitFor(() => expect(fetchBasePreview).toHaveBeenCalledTimes(2));
    expect(naLista("Valor")).toHaveTextContent(/^Valor.*valor$/);
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS$/);
    expect(celulas("ABS")).toEqual(["1.234,50", "sem valor"]);
    expect(topo()).toHaveTextContent("1.034 linhas.");

    await act(async () => chegada.responder());
    await waitFor(() => expect(celulas("ABS")).toEqual(["17,50", "9,87"]));
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS.*valor$/);
    expect(naLista("Valor")).toHaveTextContent(/^Valor$/);
    expect(topo()).toHaveTextContent("1.035 linhas.");
    expect(await screen.findByText("Nenhum problema nos dados.")).toBeInTheDocument();
    expect(fetchBasePreview).toHaveBeenCalledTimes(2);
});

it("se a versão nova não carrega, a tela diz, continua inteira na de antes, e deixa tentar de novo", async () => {
    const { usuario } = await abrir();
    trocarColunaDeValor(1, "icms");
    vi.mocked(fetchBasePreview).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    await voltarParaAJanela();
    expect(await screen.findByRole("alert")).toHaveTextContent("A base mudou, e a planilha nova não carregou: banco ocupado");
    expect(naLista("Valor")).toHaveTextContent(/^Valor.*valor$/);
    expect(celulas("ABS")).toEqual(["1.234,50", "sem valor"]);
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(celulas("ABS")).toEqual(["17,50", "9,87"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("com uma conciliação ou atribuição em curso, a tela percebe sozinha o que ela muda na base", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mudar(1, { ...SEM_VALOR, pode_mudar: true });
    semDerivadas();
    await abrir();
    trocarColunaDeValor(1, "valor");
    await passar(2500);
    await waitFor(() => expect(titulos()).toContain("Inverter"));
    expect(naLista("Valor")).toHaveTextContent(/^Valor.*valor$/);

    mudar(1, { pode_mudar: false });
    await passar(2500);
    const perguntas = vi.mocked(fetchBases).mock.calls.length;
    await passar(10_000);
    expect(fetchBases).toHaveBeenCalledTimes(perguntas);
});

it("se só a base diz que algo pode mudá-la, a lista guardada se atualiza, e a tela acompanha até o fim", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { usuario } = montar(["/conciliacoes"]);
    await waitFor(() => expect(fetchBases).toHaveBeenCalledTimes(1));
    // Outra janela começa uma atribuição, e a lista daqui ainda vale por alguns segundos.
    mudar(1, { pode_mudar: true });
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    await planilha();
    expect(celulas("ABS")).toEqual(["1.234,50", "sem valor"]);
    await waitFor(() => expect(fetchBases).toHaveBeenCalledTimes(2));

    trocarColunaDeValor(1, "icms");
    mudar(1, { pode_mudar: false });
    await passar(2500);
    await waitFor(() => expect(celulas("ABS")).toEqual(["17,50", "9,87"]));
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS.*valor$/);
    const perguntas = vi.mocked(fetchBases).mock.calls.length;
    await passar(10_000);
    expect(fetchBases).toHaveBeenCalledTimes(perguntas);
});

it("trocar a coluna de valor busca cada coisa uma vez", async () => {
    const { usuario } = await abrir();
    await screen.findByText("Nenhum problema nos dados.");
    for (const pedido of [fetchBasePreview, fetchBases, getBase]) vi.mocked(pedido).mockClear();
    await escolher(usuario, "ICMS", "menuitemradio", "Coluna de valor da base");
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent(/^ICMS.*valor$/));
    await act(() => espera(50));
    expect([fetchBasePreview, fetchBases, getBase].map((pedido) => vi.mocked(pedido).mock.calls.length)).toEqual([1, 1, 1]);
});

it("a marca de dinheiro não busca as linhas de novo, e a seguinte não espera", async () => {
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitemcheckbox", "Mostrar como dinheiro");
    await escolher(usuario, "Valor", "menuitemcheckbox", "Mostrar como dinheiro");
    await waitFor(() => expect(setBaseColumnMonetary).toHaveBeenCalledTimes(2));
    await act(() => espera(50));
    expect([celulas("ICMS"), celulas("Valor")]).toEqual([["17,50", "9,87"], ["-1234.5", "sem valor"]]);
    expect(fetchBasePreview).toHaveBeenCalledTimes(1);
});

it("se a base também mudou em outra janela, a marca de dinheiro traz a versão nova inteira", async () => {
    const { usuario } = await abrir();
    trocarColunaDeValor(1, "icms");
    await escolher(usuario, "Valor", "menuitemcheckbox", "Mostrar como dinheiro");
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent(/^ICMS.*valor$/));
    expect(celulas("ABS")).toEqual(["17,50", "9,87"]);
    expect(celulas("Valor")).toEqual(["-1234.5", "sem valor"]);
});

it("a resposta atrasada, de antes da marca, não a desfaz", async () => {
    const { usuario } = await abrir();
    const deAntes = resposta(previa(1));
    const chegada = pendente<void>();
    vi.mocked(fetchBasePreview).mockImplementationOnce(async () => (await chegada.promessa, deAntes));
    // A cópia que já existe não muda a base, mas busca a planilha.
    vi.mocked(createDerivedColumn).mockResolvedValueOnce(resposta({ background: false, column: "abs_valor", jaExistia: true }));
    await escolher(usuario, "Valor", "menuitem", "Criar cópia sem sinal");
    await waitFor(() => expect(fetchBasePreview).toHaveBeenCalledTimes(2));
    await escolher(usuario, "ICMS", "menuitemcheckbox", "Mostrar como dinheiro");
    await waitFor(() => expect(existe(1).versao).toBe(4));
    await act(async () => chegada.responder());
    await act(() => espera(50));
    expect(celulas("ICMS")).toEqual(["17,50", "9,87"]);
    expect(within(await menuDa(usuario, "ICMS")).getByRole("menuitemcheckbox")).toHaveAttribute("aria-checked", "true");
});

// ---------------------------------------------------------------- lista de colunas e busca

it("a lista marca a coluna de valor e as que o app criou", async () => {
    await abrir();
    expect(naLista("Valor")).toHaveTextContent(/^Valor.*valor$/);
    expect(naLista("ABS")).toHaveTextContent(/do app$/);
    expect(naLista("Inverter")).toHaveTextContent(/do app$/);
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS$/);
    expect(screen.queryByText("sugestão")).not.toBeInTheDocument();
});

it("a busca não liga para acento nem maiúscula, e Enter leva até o cabeçalho da coluna", async () => {
    const vistos = rolagens();
    const { usuario } = await abrir();
    const campo = screen.getByRole("searchbox", { name: "Achar coluna" });
    await usuario.type(campo, "HISTORICO");
    expect(within(lista()).getAllByRole("listitem")).toHaveLength(1);
    await usuario.keyboard("{Enter}");
    expect(vistos).toEqual(["Histórico"]);
    expect(botaoDaColuna("Histórico")).toHaveFocus();
    // A planilha continua inteira: a busca é para chegar à coluna.
    expect(titulos()).toHaveLength(6);

    await usuario.clear(campo);
    await usuario.type(campo, "cofins{Enter}");
    expect(screen.getByText("Nenhuma coluna com “cofins” no nome.")).toBeInTheDocument();
    expect(campo).toHaveFocus();
});

it("clicar numa coluna da lista leva até ela", async () => {
    const vistos = rolagens();
    const { usuario } = await abrir();
    await usuario.click(within(naLista("Inverter")).getByRole("button"));
    expect(vistos).toEqual(["Inverter"]);
    expect(botaoDaColuna("Inverter")).toHaveFocus();
});

it("pelo teclado, a lista e os cabeçalhos são uma parada cada, e as setas andam dentro deles", async () => {
    const { usuario } = await abrir();
    await usuario.click(screen.getByRole("searchbox", { name: "Achar coluna" }));
    await usuario.tab();
    expect(within(naLista("Data")).getByRole("button")).toHaveFocus();
    await usuario.keyboard("{ArrowDown}{ArrowDown}");
    expect(within(naLista("Valor")).getByRole("button")).toHaveFocus();
    await usuario.tab();
    expect(screen.getByRole("region", { name: "Planilha" })).toHaveFocus();
    await usuario.tab();
    expect(botaoDaColuna("Data")).toHaveFocus();
    await usuario.keyboard("{ArrowRight}");
    expect(botaoDaColuna("Histórico")).toHaveFocus();
    await usuario.keyboard("{End}");
    expect(botaoDaColuna("Inverter")).toHaveFocus();
    // Quem volta com Tab encontra a coluna em que estava.
    await usuario.tab({ shift: true });
    await usuario.tab();
    expect(botaoDaColuna("Inverter")).toHaveFocus();
});

// ---------------------------------------------------------------- coluna de valor

it("o menu da coluna marca a coluna de valor atual, e escolher outra cria ABS e Inverter", async () => {
    const { usuario } = await abrir();
    const daAtual = within(await menuDa(usuario, "Valor")).getByRole("menuitemradio", { name: "Coluna de valor da base" });
    expect(daAtual).toHaveAttribute("aria-checked", "true");
    await usuario.keyboard("{Escape}");

    const pedido = pendente<void>();
    const definir = vi.mocked(setColunaValor).getMockImplementation()!;
    vi.mocked(setColunaValor).mockImplementationOnce(async (...args) => (await pedido.promessa, definir(...args)));
    await escolher(usuario, "ICMS", "menuitemradio", "Coluna de valor da base");
    expect(vi.mocked(setColunaValor).mock.calls).toEqual([[1, "icms"]]);
    expect(naLista("ICMS")).toHaveTextContent("Criando ABS e Inverter");
    expect(botaoDaColuna("ICMS")).toHaveAccessibleDescription("Criando ABS e Inverter");

    // Enquanto cria, nenhum menu manda outra.
    const doHistorico = within(await menuDa(usuario, "Histórico")).getByRole("menuitemradio", { name: "Coluna de valor da base" });
    expect(doHistorico).toHaveAttribute("aria-disabled", "true");
    await usuario.keyboard("{Escape}");

    pedido.responder();
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent(/^ICMS.*valor$/));
    expect(naLista("Valor")).toHaveTextContent(/^Valor$/);
    expect(celulas("ABS")).toEqual(["17,50", "9,87"]);
    expect(within(await menuDa(usuario, "ICMS")).getByRole("menuitemradio")).toHaveAttribute("aria-checked", "true");
    expect(setColunaValor).toHaveBeenCalledTimes(1);
});

it("escolher a que já é a de valor não pede nada", async () => {
    const { usuario } = await abrir();
    await escolher(usuario, "Valor", "menuitemradio", "Coluna de valor da base");
    expect(setColunaValor).not.toHaveBeenCalled();
});

it("se a troca da coluna de valor falha, a coluna diz o motivo e a de antes continua", async () => {
    vi.mocked(setColunaValor).mockRejectedValue(recusa(500, "disco cheio"));
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitemradio", "Coluna de valor da base");
    expect(await within(naLista("ICMS")).findByRole("alert")).toHaveTextContent("A coluna de valor não mudou: disco cheio");
    expect(naLista("Valor")).toHaveTextContent(/valor$/);
    await usuario.click(within(naLista("ICMS")).getByRole("button", { name: /^Dispensar/ }));
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS$/);
});

it("sem coluna de valor, a tela pede a escolha e marca as sugestões", async () => {
    mudar(1, { coluna_valor: null });
    servidor.colunas = servidor.colunas.filter((c) => !c.derivada);
    servidor.sugestoes = ["valor", "icms"];
    const { usuario } = await abrir();
    const pedido = "Escolha a coluna de valor para criar ABS e Inverter. Sem escolha, vale a coluna da primeira conciliação.";
    expect(screen.getByText(pedido)).toBeInTheDocument();
    await waitFor(() => expect(naLista("Valor")).toHaveTextContent(/sugestão$/));
    expect(naLista("ICMS")).toHaveTextContent(/sugestão$/);
    expect(naLista("Data")).toHaveTextContent(/^Data$/);
    await escolher(usuario, "Valor", "menuitemradio", "Coluna de valor da base");
    await waitFor(() => expect(screen.queryByText(pedido)).not.toBeInTheDocument());
    expect(screen.queryByText("sugestão")).not.toBeInTheDocument();
});

it.each([
    ["contábil", 1, "O app cria ABS (valor sem sinal) e Inverter (valor original).", "Criada pelo app: valor original."],
    ["fiscal", 2, "O app cria ABS (valor sem sinal) e Inverter (valor com o sinal trocado).", "Criada pelo app: valor com o sinal trocado."],
])("o menu explica ABS e Inverter na base %s", async (_, id, aoEscolher, daInverter) => {
    const { usuario } = await abrir([`/bases/${id}`]);
    expect(within(await menuDa(usuario, "ICMS")).getByRole("menuitemradio")).toHaveAccessibleDescription(aoEscolher);
    await usuario.keyboard("{Escape}");
    const daDerivada = await menuDa(usuario, "Inverter");
    expect(within(daDerivada).queryByRole("menuitemradio")).not.toBeInTheDocument();
    expect(daDerivada).toHaveTextContent(daInverter);
});

// ---------------------------------------------------------------- dinheiro

it("Mostrar como dinheiro muda a coluna na hora, antes da resposta", async () => {
    vi.mocked(setBaseColumnMonetary).mockReturnValue(new Promise(() => {}));
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitemcheckbox", "Mostrar como dinheiro");
    expect(vi.mocked(setBaseColumnMonetary).mock.calls).toEqual([[1, 4, true]]);
    expect(celulas("ICMS")).toEqual(["17,50", "9,87"]);
    expect(within(await menuDa(usuario, "ICMS")).getByRole("menuitemcheckbox")).toHaveAttribute("aria-checked", "true");
});

it("se não grava, a coluna volta a ser como era, com o motivo", async () => {
    const pedido = pendente<never>();
    vi.mocked(setBaseColumnMonetary).mockReturnValue(pedido.promessa);
    const { usuario } = await abrir();
    await escolher(usuario, "Valor", "menuitemcheckbox", "Mostrar como dinheiro");
    expect(vi.mocked(setBaseColumnMonetary).mock.calls).toEqual([[1, 3, false]]);
    expect(celulas("Valor")).toEqual(["-1234.5", "sem valor"]);
    pedido.falhar(recusa(500, "banco ocupado"));
    expect(await within(naLista("Valor")).findByRole("alert")).toHaveTextContent("A coluna não mudou: banco ocupado");
    expect(celulas("Valor")).toEqual(["\u22121.234,50", "sem valor"]);
});

it("numa coluna de texto, a marca de dinheiro não muda nada do que se lê, e pode ser tirada", async () => {
    const { usuario } = await abrir();
    await escolher(usuario, "Histórico", "menuitemcheckbox", "Mostrar como dinheiro");
    expect(celulas("Histórico")).toEqual(["NF 1", ""]);
    await escolher(usuario, "Histórico", "menuitemcheckbox", "Mostrar como dinheiro");
    expect(vi.mocked(setBaseColumnMonetary).mock.calls).toEqual([[1, 2, true], [1, 2, false]]);
});

// ---------------------------------------------------------------- cópias

it("a cópia mostra o andamento na coluna, e a coluna nova aparece à vista, sem mexer no foco", async () => {
    const vistos = rolagens();
    const pedido = pendente<void>();
    const copiar = vi.mocked(createDerivedColumn).getMockImplementation()!;
    vi.mocked(createDerivedColumn).mockImplementationOnce(async (...args) => (await pedido.promessa, copiar(...args)));
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitem", "Criar cópia sem sinal");
    expect(vi.mocked(createDerivedColumn).mock.calls).toEqual([[1, "icms", "ABS"]]);
    expect(naLista("ICMS")).toHaveTextContent("Criando a cópia sem sinal");
    expect(botaoDaColuna("ICMS")).toHaveFocus();
    expect(vistos).toEqual([]);

    pedido.responder();
    await waitFor(() => expect(titulos()).toContain("abs_icms"));
    await waitFor(() => expect(vistos).toEqual(["abs_icms"]));
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS$/);
    expect(botaoDaColuna("ICMS")).toHaveFocus();
    expect(screen.getByText("Coluna abs_icms criada.")).toBeInTheDocument();
});

it("pedir de novo enquanto cria não manda outra", async () => {
    vi.mocked(createDerivedColumn).mockReturnValue(new Promise(() => {}));
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitem", "Criar cópia com sinal trocado");
    expect(vi.mocked(createDerivedColumn).mock.calls).toEqual([[1, "icms", "INVERTER"]]);
    const menu = await menuDa(usuario, "ICMS");
    expect(within(menu).getByRole("menuitem", { name: "Criar cópia com sinal trocado" })).toHaveAttribute("aria-disabled", "true");
    expect(within(menu).getByRole("menuitem", { name: "Criar cópia sem sinal" })).not.toHaveAttribute("aria-disabled");
});

it("se a cópia já existe, a tela diz qual é e leva até ela", async () => {
    const vistos = rolagens();
    servidor.linhas = servidor.linhas.map((l) => ({ ...l, abs_icms: "1" }));
    servidor.colunas = [...servidor.colunas, coluna(9, "abs_icms", "abs_icms", { is_monetary: 1 })];
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitem", "Criar cópia sem sinal");
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent("A cópia sem sinal já existe: abs_icms."));
    expect(vistos).toEqual(["abs_icms"]);
    expect(within(naLista("ICMS")).queryByRole("alert")).not.toBeInTheDocument();
});

it("se quem já existe é a que o app criou, a tela a chama pelo nome que aparece", async () => {
    vi.mocked(createDerivedColumn).mockResolvedValue(resposta({ success: true, background: false, column: "abs_valor", rowsUpdated: 2, jaExistia: true }));
    const { usuario } = await abrir();
    await escolher(usuario, "Valor", "menuitem", "Criar cópia sem sinal");
    await waitFor(() => expect(naLista("Valor")).toHaveTextContent("A cópia sem sinal já existe: ABS."));
});

it("se a cópia falha, o motivo fica onde estava o andamento", async () => {
    vi.mocked(createDerivedColumn).mockRejectedValue(new Error("Network Error"));
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitem", "Criar cópia sem sinal");
    const motivo = "A cópia sem sinal não foi criada. O app não respondeu. Veja se ele ainda está aberto e tente de novo.";
    expect(await within(naLista("ICMS")).findByRole("alert")).toHaveTextContent(motivo);
    expect(botaoDaColuna("ICMS")).toHaveAccessibleDescription(motivo);
});

const copia = (id: number, status: JobStatus, campos: Partial<Copia> = {}): Copia => ({
    id,
    source_column: "icms",
    target_column: null,
    operation: "ABS",
    status,
    created_at: "2026-12-02 10:00:00",
    ...campos,
});
const emSegundoPlano = () =>
    vi.mocked(createDerivedColumn).mockImplementation(async (_, de, operation) => {
        servidor.copias = [copia(7, "PENDING", { source_column: de, operation })];
        return resposta({ success: true, background: true, jobId: 7, rowCount: 90_000 });
    });

it("na base grande, o andamento sobrevive a sair da tela e voltar, e a coluna aparece no fim", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const vistos = rolagens();
    emSegundoPlano();
    const { usuario } = await abrir();
    await escolher(usuario, "ICMS", "menuitem", "Criar cópia sem sinal");
    await waitFor(() => expect(servidor.copias).toHaveLength(1));
    expect(naLista("ICMS")).toHaveTextContent("Criando a cópia sem sinal");

    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    servidor.copias = [copia(7, "RUNNING")];
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    await planilha();
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent("Criando a cópia sem sinal"));
    expect(createDerivedColumn).toHaveBeenCalledTimes(1);

    gravar(coluna(40, "abs_icms", "abs_icms", { is_monetary: 1 }), "icms");
    outraVersao();
    servidor.copias = [copia(7, "DONE", { target_column: "abs_icms", ja_existia: 0 })];
    await passar(2500);
    await waitFor(() => expect(titulos()).toContain("abs_icms"));
    await waitFor(() => expect(vistos).toEqual(["abs_icms"]));
    expect(naLista("ICMS")).toHaveTextContent(/^ICMS$/);

    // Sem nada em curso, ninguém pergunta mais.
    const perguntas = vi.mocked(getDerivedColumnJobs).mock.calls.length;
    await passar(10_000);
    expect(getDerivedColumnJobs).toHaveBeenCalledTimes(perguntas);
});

it.each(["quem pediu", "quem abriu a tela no meio"])("na base grande, pedir uma cópia que já existe também diz qual é, a %s", async (quem) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    gravar(coluna(40, "abs_icms", "abs_icms", { is_monetary: 1 }), "icms");
    emSegundoPlano();
    if (quem !== "quem pediu") servidor.copias = [copia(7, "RUNNING")];
    const { usuario } = await abrir();
    if (quem === "quem pediu") await escolher(usuario, "ICMS", "menuitem", "Criar cópia sem sinal");
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent("Criando a cópia sem sinal"));
    servidor.copias = [copia(7, "DONE", { target_column: "abs_icms", ja_existia: 1 })];
    await passar(2500);
    await waitFor(() => expect(naLista("ICMS")).toHaveTextContent("A cópia sem sinal já existe: abs_icms."));
    expect(screen.queryByText(/criada\.$/)).not.toBeInTheDocument();
});

it("dispensar a falha de uma cópia vale também para quem abre a tela de novo", async () => {
    servidor.copias = [copia(8, "FAILED", { erro: "disco cheio" }), copia(7, "FAILED", { erro: "a de antes" })];
    const { usuario } = await abrir();
    await within(naLista("ICMS")).findByRole("alert");
    await usuario.click(within(naLista("ICMS")).getByRole("button", { name: /^Dispensar/ }));
    expect(within(naLista("ICMS")).queryByRole("alert")).not.toBeInTheDocument();
    expect(vi.mocked(deleteDerivedColumnJob).mock.calls).toEqual([[1, 8]]);
    expect(servidor.copias).toEqual([]);
    expect(within(naLista("ICMS")).getByRole("button")).toHaveFocus();
});

it("se a falha não pôde ser apagada, ela volta", async () => {
    servidor.copias = [copia(8, "FAILED", { erro: "disco cheio" })];
    vi.mocked(deleteDerivedColumnJob).mockRejectedValue(new Error("Network Error"));
    const { usuario } = await abrir();
    await within(naLista("ICMS")).findByRole("alert");
    await usuario.click(within(naLista("ICMS")).getByRole("button", { name: /^Dispensar/ }));
    expect(await within(naLista("ICMS")).findByRole("alert")).toHaveTextContent("disco cheio");
});

it("a cópia que falhou em segundo plano diz por quê, também para quem estava fora", async () => {
    servidor.copias = [copia(7, "FAILED", { erro: "disco cheio" })];
    const { usuario } = await abrir();
    expect(await within(naLista("ICMS")).findByRole("alert")).toHaveTextContent("A cópia sem sinal não foi criada: disco cheio");
    // Tentar de novo limpa o erro.
    vi.mocked(createDerivedColumn).mockReturnValue(new Promise(() => {}));
    await escolher(usuario, "ICMS", "menuitem", "Criar cópia sem sinal");
    expect(within(naLista("ICMS")).queryByRole("alert")).not.toBeInTheDocument();
    expect(naLista("ICMS")).toHaveTextContent("Criando a cópia sem sinal");
});

it("falha de antes da última leitura, ou já refeita, é passado", async () => {
    servidor.copias = [
        copia(10, "FAILED", { source_column: "valor", erro: "de agora" }),
        copia(9, "DONE", { target_column: "abs_icms" }),
        copia(8, "FAILED", { erro: "velho" }),
        copia(7, "FAILED", { operation: "INVERTER", erro: "de antes", created_at: "2026-11-30 10:00:00" }),
    ];
    await abrir();
    expect(await within(naLista("Valor")).findByRole("alert")).toHaveTextContent("de agora");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
});

it("só oferece cópia onde há número, também nas colunas que o app criou", async () => {
    servidor.colunas = [...servidor.colunas, coluna(9, "Desconto", "desconto"), coluna(10, "abs_total", "abs_total")];
    servidor.linhas = servidor.linhas.map((l) => ({ ...l, desconto: null, abs_total: "1.5" }));
    servidor.numeros.abs_total = [1.5, 1.5];
    const { usuario } = await abrir();
    const daValor = ["Coluna de valor da base", "Mostrar como dinheiro"];
    const copias = ["Criar cópia sem sinal", "Criar cópia com sinal trocado"];
    expect(await itensDoMenu(usuario, "ICMS")).toEqual([...daValor, ...copias]);
    expect(await itensDoMenu(usuario, "Histórico")).toEqual(daValor);
    expect(await itensDoMenu(usuario, "Data")).toEqual(daValor);
    expect(await itensDoMenu(usuario, "ABS")).toEqual(["Mostrar como dinheiro", ...copias]);
    expect(await itensDoMenu(usuario, "Inverter")).toEqual(["Mostrar como dinheiro", ...copias]);
    // Feita por uma cópia, ou com esse nome na planilha.
    expect(await itensDoMenu(usuario, "abs_total")).toEqual([...daValor, ...copias]);
    // Vazia nas primeiras 50 linhas: não dá para saber, então oferece.
    expect(await itensDoMenu(usuario, "Desconto")).toEqual([...daValor, ...copias]);
});

// ---------------------------------------------------------------- leitura

it("base ainda não lida mostra Ler arquivo no lugar da planilha", async () => {
    localStorage.setItem("autoIngestEnabled", "false");
    mudar(1, NAO_LIDA);
    const { usuario } = montar();
    await usuario.dblClick(await screen.findByRole("button", { name: "Ler arquivo" }));
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, {}]]);
    expect(await screen.findByText("Na fila para ler")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Conciliar esta base" })).not.toBeInTheDocument();
    expect(fetchBasePreview).not.toHaveBeenCalled();
    expect(document.body).not.toHaveFocus();
});

it("a tela acompanha a leitura: da fila para lendo, e daí para a planilha, com os avisos novos", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mudar(1, { ...NAO_LIDA, ...leitura("PENDING") });
    montar();
    expect(await screen.findByText("Na fila para ler")).toBeInTheDocument();
    mudar(1, leitura("RUNNING"));
    await passar(2500);
    expect(screen.getByText("Lendo o arquivo")).toBeInTheDocument();
    mudar(1, { ...RAZAO, ...leitura("DONE"), rowCount: 283 });
    await passar(2500);
    await planilha();
    expect(topo()).toHaveTextContent("283 linhas.");
    // Quem ouve a tela sabe que a planilha chegou, e quem a vê não precisa de aviso rápido.
    expect(screen.getByText("Arquivo lido.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(await screen.findByText("Nenhum problema nos dados.")).toBeInTheDocument();
});

it("a leitura que falhou mostra o motivo inteiro e deixa ler de novo", async () => {
    const erro = Array.from({ length: 13 }, (_, i) => `Detalhe ${i} da leitura.`).join("\n");
    mudar(1, { ...NAO_LIDA, ...leitura("FAILED", erro) });
    const { usuario } = montar();
    expect(await screen.findByRole("heading", { name: "A leitura do arquivo falhou" })).toBeInTheDocument();
    expect(screen.getByText(/Detalhe 12 da leitura\./).textContent).toBe(erro);
    expect(screen.queryByRole("button", { name: "Ver a mensagem inteira" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Ler o arquivo de novo" }));
    // Sem dados, não há o que perder: não pergunta.
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, {}]]);
    expect(await screen.findByText("Na fila para ler")).toBeInTheDocument();
});

it("a releitura que falhou mostra a planilha de antes e diz isso acima dela", async () => {
    mudar(1, leitura("FAILED", "Arquivo não encontrado"));
    await abrir();
    expect(screen.getByText("A última leitura falhou. Valem os dados de antes. Motivo: Arquivo não encontrado")).toBeInTheDocument();
});

it("ler de novo pergunta antes, e a recusa do pedido aparece na tela", async () => {
    vi.mocked(ingestBase).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    await pedir(usuario, "Ler o arquivo de novo");
    expect(await screen.findByRole("alertdialog")).toHaveAccessibleName("Ler Razão 223 de novo?");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("as marcas de dinheiro desta base serão perdidas");
    await usuario.click(screen.getByRole("button", { name: "Ler de novo" }));
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, { reler: true }]]);
    expect(await screen.findByRole("alert")).toHaveTextContent("A leitura não começou: banco ocupado");
    expect(screen.queryByText("Arquivo lido.")).not.toBeInTheDocument();

    await pedir(usuario, "Ler o arquivo de novo");
    await usuario.click(await screen.findByRole("button", { name: "Ler de novo" }));
    expect(await screen.findByText("Na fila para ler")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

it("com base de referência, ler de novo traz as marcas de dinheiro dela", async () => {
    servidor.bases = [{ ...RAZAO, reference_base_id: 3 }, { ...RAZAO, id: 3, nome: "Modelo", periodo: "10/2025", periodoChave: "2025-10" }];
    const { usuario } = await abrir();
    await pedir(usuario, "Ler o arquivo de novo");
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("as marcas de dinheiro voltam a ser as de Modelo, 10/2025.");
});

it("enquanto lê, o que mexe nos dados não pode ser pedido", async () => {
    mudar(1, leitura("RUNNING"));
    const { usuario } = montar();
    await screen.findByText("Lendo o arquivo");
    expect((await menuDaBase(usuario)).map((i) => i.getAttribute("aria-disabled"))).toEqual([null, null, "true", "true", "true"]);
});

// ---------------------------------------------------------------- renomear

const abrirRenomear = async (usuario: Usuario) => {
    await pedir(usuario, "Renomear ou trocar período");
    return screen.findByRole("dialog", { name: "Renomear ou trocar período" });
};

it("renomear manda nome e período, e a tela mostra o novo", async () => {
    const { usuario, cache } = await abrir();
    cache.setQueryData(["conciliacoes"], []);
    const dialogo = await abrirRenomear(usuario);
    const nome = within(dialogo).getByRole("textbox", { name: "Nome" });
    const periodo = within(dialogo).getByRole("textbox", { name: "Período" });
    expect(nome).toHaveFocus();
    expect(periodo).toHaveAccessibleDescription("MM/AAAA");
    await usuario.clear(nome);
    await usuario.type(nome, " Razão 224 ");
    await usuario.clear(periodo);
    await usuario.type(periodo, "12/2025{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(vi.mocked(patchBase).mock.calls).toEqual([[1, { nome: "Razão 224", periodo: "12/2025" }]]);
    expect(screen.getByRole("heading", { level: 1, name: "Razão 224" })).toBeInTheDocument();
    expect(cache.getQueryState(["conciliacoes"])?.isInvalidated).toBe(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Mais ações" })).toHaveFocus());
});

it.each([
    ["Nome", "Dê um nome à base."],
    ["Período", "Diga o período, como 11/2025."],
])("%s vazio não passa, e o campo diz o que falta", async (campo, erro) => {
    const { usuario } = await abrir();
    const dialogo = await abrirRenomear(usuario);
    const vazio = within(dialogo).getByRole("textbox", { name: campo });
    await usuario.clear(vazio);
    await usuario.type(vazio, "   {Enter}");
    expect(patchBase).not.toHaveBeenCalled();
    expect(vazio).toBeInvalid();
    expect(vazio).toHaveFocus();
    expect(vazio).toHaveAccessibleDescription(expect.stringContaining(erro));
});

it("período que não é mês e ano não impede, mas o diálogo diz o que acontece", async () => {
    const { usuario } = await abrir();
    const dialogo = await abrirRenomear(usuario);
    const periodo = within(dialogo).getByRole("textbox", { name: "Período" });
    expect(periodo).not.toHaveAccessibleDescription(expect.stringContaining("fora dos meses"));
    await usuario.clear(periodo);
    await usuario.type(periodo, "1º tri");
    expect(periodo).toHaveAccessibleDescription(expect.stringContaining("fora dos meses"));
    await usuario.keyboard("{Enter}");
    await waitFor(() => expect(patchBase).toHaveBeenCalledWith(1, expect.objectContaining({ periodo: "1º tri" })));
});

it("sem mudar nada, Salvar só fecha", async () => {
    const { usuario } = await abrir();
    await abrirRenomear(usuario);
    await usuario.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patchBase).not.toHaveBeenCalled();
});

it("se não salva, o diálogo continua aberto, com o motivo e o que foi digitado", async () => {
    vi.mocked(patchBase).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    const dialogo = await abrirRenomear(usuario);
    await usuario.clear(within(dialogo).getByRole("textbox", { name: "Nome" }));
    await usuario.keyboard("Outro{Enter}");
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("Não foi possível salvar: banco ocupado");
    expect(within(dialogo).getByRole("textbox", { name: "Nome" })).toHaveValue("Outro");
    await usuario.click(within(dialogo).getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Outro" })).toBeInTheDocument());
});

// ---------------------------------------------------------------- detalhes do arquivo

const fatos = async (usuario: Usuario) => {
    await pedir(usuario, "Detalhes do arquivo");
    const painel = await screen.findByRole("dialog", { name: "Detalhes do arquivo" });
    return Object.fromEntries(within(painel).getAllByRole("term").map((t) => [t.textContent, t.nextElementSibling!.textContent]));
};

it("os detalhes mostram o arquivo como a pessoa o conhece, sem a pasta e o prefixo do app", async () => {
    vi.stubEnv("TZ", "America/Sao_Paulo");
    servidor.avisos = [aviso(3, "info", "2 linha(s) em branco no meio da planilha foram ignoradas.")];
    const { usuario } = await abrir();
    expect(await fatos(usuario)).toEqual({
        Arquivo: "razao_11.xlsx",
        Importado: "01/12/2026, 06:59",
        Subtipo: "Razão",
        "Linha do cabeçalho": "6",
        "Primeira coluna": "AB",
        Linhas: "1.034",
        Colunas: "6, sendo 2 criadas pelo app",
    });
    // O que a leitura informou continua ao alcance, mesmo sem ser um problema.
    expect(await screen.findByText("2 linha(s) em branco no meio da planilha foram ignoradas.")).toBeInTheDocument();
});

it.each([
    ["C:\\Users\\x\\uploads\\0123456789abcdef0123456789abcdef_Razão 11.xlsx", "Razão 11.xlsx"],
    ["storage/uploads/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.xlsx", "O nome não ficou guardado"],
    [null, "O nome não ficou guardado"],
])("arquivo guardado em %s", async (arquivo_caminho, dito) => {
    mudar(1, { arquivo_caminho });
    const { usuario } = await abrir();
    expect((await fatos(usuario)).Arquivo).toBe(dito);
});

it("a base de referência é um link, ou não existe mais", async () => {
    servidor.bases = [{ ...RAZAO, reference_base_id: 3 }, { ...RAZAO, id: 3, nome: "Razão modelo", periodo: "10/2025", periodoChave: "2025-10" }];
    const { usuario, cache } = await abrir();
    await fatos(usuario);
    expect(screen.getByRole("link", { name: "Razão modelo, 10/2025" })).toHaveAttribute("href", "/bases/3");
    servidor.bases = servidor.bases.slice(0, 1);
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    expect(await screen.findByText("não existe mais")).toBeInTheDocument();
});

// ---------------------------------------------------------------- formato de outra base

const abrirFormato = async (usuario: Usuario) => {
    await pedir(usuario, "Usar formato de outra base");
    return screen.findByRole("dialog", { name: "Usar formato de outra base" });
};
const outra = (id: number, nome: string, campos: Partial<Base> = {}): Base => ({ ...RAZAO, id, nome, ...campos });

it("lista as bases lidas do mesmo tipo e subtipo, e usa o formato da escolhida", async () => {
    servidor.bases = [
        RAZAO,
        outra(3, "Modelo", { periodo: "10/2025", periodoChave: "2025-10" }),
        outra(4, "Outro subtipo", { subtype: "Impostos" }),
        outra(5, "Sem ler", { ...NAO_LIDA, ingest_status: "FAILED" }),
        LIVRO,
    ];
    vi.mocked(reuseMonetaryFlags).mockResolvedValue(resposta({ success: true, details: [{ baseId: 1, updated: 2 }] }));
    const { usuario } = await abrir();
    const painel = await abrirFormato(usuario);
    expect(within(painel).getAllByRole("radio")).toHaveLength(1);
    expect(within(painel).getByRole("radio", { name: "Modelo" })).toHaveAccessibleDescription("10/2025");
    expect(painel).toHaveTextContent("As colunas que são dinheiro lá passam a ser dinheiro aqui, pelo nome. A coluna sem título só entra se as duas planilhas têm exatamente os mesmos títulos. Se um nome se repete e não dá para saber qual é qual, nenhuma delas muda.");
    await usuario.click(within(painel).getByRole("radio", { name: "Modelo" }));
    await usuario.dblClick(within(painel).getByRole("button", { name: "Usar formato" }));
    expect(await within(painel).findByText("2 colunas passaram a ser dinheiro.")).toBeInTheDocument();
    expect(vi.mocked(patchBase).mock.calls).toEqual([[1, { reference_base_id: 3 }]]);
    expect(vi.mocked(reuseMonetaryFlags).mock.calls).toEqual([[3, { targetBaseIds: [1], matchBy: "excel_name" }]]);
});

it("a que já tem referência pode deixar de usar", async () => {
    servidor.bases = [{ ...RAZAO, reference_base_id: 3 }, outra(3, "Modelo")];
    const { usuario } = await abrir();
    const painel = await abrirFormato(usuario);
    expect(within(painel).getByRole("radio", { name: "Modelo" })).toBeChecked();
    await usuario.click(within(painel).getByRole("radio", { name: "Nenhuma base" }));
    await usuario.click(within(painel).getByRole("button", { name: "Deixar de usar" }));
    expect(await within(painel).findByText("Esta base não usa mais o formato de outra.")).toBeInTheDocument();
    expect(vi.mocked(patchBase).mock.calls).toEqual([[1, { reference_base_id: null }]]);
    expect(reuseMonetaryFlags).not.toHaveBeenCalled();
});

it("se as marcas não passam, o painel diz o que ficou feito e deixa tentar de novo", async () => {
    servidor.bases = [RAZAO, outra(3, "Modelo")];
    vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    const painel = await abrirFormato(usuario);
    await usuario.click(within(painel).getByRole("radio", { name: "Modelo" }));
    await usuario.click(within(painel).getByRole("button", { name: "Usar formato" }));
    expect(await within(painel).findByRole("alert")).toHaveTextContent(
        "A base de referência foi trocada, mas as marcas de dinheiro não passaram: banco ocupado",
    );
    await usuario.click(within(painel).getByRole("button", { name: "Usar formato" }));
    expect(await within(painel).findByText("Nenhuma coluna mudou.")).toBeInTheDocument();
});

it("se a base escolhida foi excluída em outra janela, o painel diz, e ela sai da lista", async () => {
    servidor.bases = [RAZAO, outra(3, "Modelo"), outra(4, "Outro modelo", { created_at: "2026-11-01 08:00:00" })];
    const { usuario } = await abrir();
    const painel = await abrirFormato(usuario);
    await usuario.click(within(painel).getByRole("radio", { name: "Modelo" }));
    servidor.bases = servidor.bases.filter((b) => b.id !== 3);
    await usuario.click(within(painel).getByRole("button", { name: "Usar formato" }));
    expect(await within(painel).findByRole("alert")).toHaveTextContent("A base escolhida não existe mais.");
    await waitFor(() => expect(within(painel).getAllByRole("radio")).toHaveLength(1));
    expect(within(painel).getByRole("radio", { name: "Outro modelo" })).not.toBeChecked();
    expect(within(painel).getByRole("button", { name: "Usar formato" })).toBeDisabled();
    expect(existe(1).reference_base_id).toBeUndefined();
});

it("sem nenhuma base que sirva, o painel diz isso", async () => {
    const { usuario } = await abrir();
    const painel = await abrirFormato(usuario);
    expect(painel).toHaveTextContent("Nenhuma outra base contábil do subtipo Razão foi lida.");
    expect(within(painel).queryByRole("button", { name: "Usar formato" })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- o formato da base parecida

const PARECIDA = { id: 3, nome: "Modelo", periodo: "2/2030" };
const FRASE = "Tem as mesmas colunas de Modelo, 02/2030.";
/** Como o servidor: só sugere se a base não tem referência. */
const comParecida = (updated = 3) => {
    servidor.bases = [RAZAO, outra(3, "Modelo", { periodo: "2/2030", periodoChave: "2030-02" }), outra(4, "Outro modelo")];
    vi.mocked(getBaseParecida).mockImplementation(async (id) => resposta({ data: existe(id).reference_base_id ? null : PARECIDA }));
    vi.mocked(reuseMonetaryFlags).mockResolvedValue(resposta({ success: true, details: [{ baseId: 1, updated }] }));
};
const usarODela = () => screen.queryByRole("button", { name: "Usar o formato dela" });
const PELA_METADE = "A base de referência foi trocada, mas as marcas de dinheiro não passaram: banco ocupado";

it("sugere o formato da base parecida, e só copia quando a pessoa clica", async () => {
    comParecida();
    const { usuario } = await abrir();
    expect(await screen.findByText(FRASE)).toBeInTheDocument();
    expect(usarODela()).toHaveAccessibleDescription(FRASE);
    expect(patchBase).not.toHaveBeenCalled();
    expect(reuseMonetaryFlags).not.toHaveBeenCalled();

    await usuario.dblClick(usarODela()!);
    const dito = await screen.findByText("3 colunas passaram a ser dinheiro.");
    // Uma vez só, num lugar que o leitor de tela já conhecia.
    expect(dito.closest("[role=status]")).not.toBeNull();
    expect(screen.queryByText(FRASE)).not.toBeInTheDocument();
    expect(vi.mocked(patchBase).mock.calls).toEqual([[1, { reference_base_id: 3 }]]);
    expect(vi.mocked(reuseMonetaryFlags).mock.calls).toEqual([[3, { targetBaseIds: [1], matchBy: "excel_name" }]]);
    // O botão saiu da tela com o foco.
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
});

it("sem base parecida, não sugere nada", async () => {
    await abrir();
    await waitFor(() => expect(getBaseParecida).toHaveBeenCalledTimes(1));
    expect(usarODela()).not.toBeInTheDocument();
});

it("com referência, nem pergunta; se ela não existe mais, pergunta", async () => {
    comParecida();
    mudar(1, { reference_base_id: 4 });
    const { cache } = await abrir();
    await act(() => espera(20));
    expect(getBaseParecida).not.toHaveBeenCalled();
    vi.mocked(getBaseParecida).mockResolvedValue(resposta({ data: PARECIDA }));
    servidor.bases = servidor.bases.filter((b) => b.id !== 4);
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    expect(await screen.findByText(FRASE)).toBeInTheDocument();
});

it("a base ainda não lida não recebe sugestão", async () => {
    comParecida();
    mudar(1, { ...NAO_LIDA, ingest_status: "FAILED" });
    montar();
    await screen.findByRole("heading", { level: 1, name: "Razão 223" });
    await act(() => espera(20));
    expect(getBaseParecida).not.toHaveBeenCalled();
});

it("se a referência não troca, diz o motivo, e o botão continua", async () => {
    comParecida();
    vi.mocked(patchBase).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível trocar o formato: banco ocupado");
    expect(reuseMonetaryFlags).not.toHaveBeenCalled();
    expect(usarODela()).toHaveFocus();
    await usuario.click(usarODela()!);
    expect(await screen.findByText("3 colunas passaram a ser dinheiro.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("se só as marcas não passam, diz o que ficou feito e deixa terminar, também para quem sai e volta", async () => {
    comParecida();
    vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(PELA_METADE);
    // O servidor não sugere mais nada, porque ela já tem referência.
    expect(existe(1).reference_base_id).toBe(3);
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    expect(await screen.findByText(PELA_METADE)).toBeInTheDocument();
    expect(screen.getByText(FRASE)).toBeInTheDocument();
    await usuario.click(usarODela()!);
    expect(await screen.findByText("3 colunas passaram a ser dinheiro.")).toBeInTheDocument();
    expect(screen.queryByText(PELA_METADE)).not.toBeInTheDocument();
});

it("a cópia pela metade não some com o tempo, também para quem saiu e voltou, e terminada não deixa nada", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    comParecida();
    vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario, cache } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    await screen.findByText(PELA_METADE);
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    await passar(10 * 60_000);
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    await screen.findByText(PELA_METADE);
    await passar(10 * 60_000);
    expect(screen.getByText(PELA_METADE)).toBeInTheDocument();

    await usuario.click(usarODela()!);
    await screen.findByText("3 colunas passaram a ser dinheiro.");
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    expect(cache.getMutationCache().getAll()).toEqual([]);
});

it("se a base foi lida de novo, a leitura já copiou as marcas, e a cópia pela metade não é mais assunto", async () => {
    comParecida();
    vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    mudar(1, { leituras: 1 });
    const { usuario, cache } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    await screen.findByText(PELA_METADE);
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    outraVersao(1, { leituras: 2 });
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    await planilha();
    await waitFor(() => expect(screen.queryByText(PELA_METADE)).not.toBeInTheDocument());
    expect(usarODela()).not.toBeInTheDocument();
});

/** Copia com o segundo pedido recusado, e deixa a tela aberta. */
const copiarPelaMetade = async () => {
    vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const tela = await abrir();
    await tela.usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    await screen.findByText(PELA_METADE);
    return tela;
};
const lerEmOutraJanela = () => outraVersao(1, { leituras: existe(1).leituras! + 1 });

it("lida em outra janela antes do clique, a base continua sem as marcas, e a tela não conclui que a leitura as copiou", async () => {
    comParecida();
    mudar(1, { leituras: 1 });
    vi.mocked(patchBase).mockImplementationOnce(async (id, corpo) => {
        // A lista desta tela ainda não sabe da leitura.
        lerEmOutraJanela();
        mudar(id, corpo as Partial<Base>);
        return resposta({ data: existe(id) });
    });
    const { usuario } = await copiarPelaMetade();
    expect(usarODela()).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    expect(await screen.findByText(PELA_METADE)).toBeInTheDocument();
    expect(usarODela()).toBeInTheDocument();
});

it("lida de novo com a tela aberta, saem o botão e o aviso da cópia pela metade", async () => {
    comParecida();
    mudar(1, { leituras: 1 });
    const { cache } = await copiarPelaMetade();
    lerEmOutraJanela();
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await waitFor(() => expect(usarODela()).not.toBeInTheDocument());
    expect(screen.queryByText(PELA_METADE)).not.toBeInTheDocument();
});

it.each([
    ["nada foi gravado", false, recusa(500, "banco ocupado")],
    ["não se sabe se a referência foi gravada", true, new Error("Network Error")],
])("se %s, ler a base de novo não tira o aviso nem o botão", async (_, gravou, erro) => {
    comParecida();
    mudar(1, { leituras: 1 });
    vi.mocked(patchBase).mockImplementationOnce(async (id, corpo) => {
        if (gravou) mudar(id, corpo as Partial<Base>);
        throw erro;
    });
    const { usuario, cache } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    await screen.findByRole("alert");
    lerEmOutraJanela();
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await act(() => espera(20));
    expect(screen.getByRole("alert")).toHaveTextContent(/^Não foi possível trocar o formato/);
    expect(usarODela()).toBeInTheDocument();
});

it("o que faltou também se termina no painel, e a falha sai da tela", async () => {
    comParecida();
    vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const { usuario } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    await screen.findByText(PELA_METADE);
    const painel = await abrirFormato(usuario);
    await usuario.click(within(painel).getByRole("button", { name: "Usar formato" }));
    expect(await within(painel).findByText("3 colunas passaram a ser dinheiro.")).toBeInTheDocument();
    expect(screen.queryByText(PELA_METADE)).not.toBeInTheDocument();
    expect(screen.queryByText(FRASE)).not.toBeInTheDocument();
});

it("a cópia feita no painel também refaz a conferência dos nomes", async () => {
    comParecida();
    const { usuario, cache } = await abrir();
    cache.setQueryData(["nomesDeColuna", "de antes"], { bases: [], impedimentos: [] });
    const painel = await abrirFormato(usuario);
    await usuario.click(within(painel).getByRole("radio", { name: "Modelo" }));
    await usuario.click(within(painel).getByRole("button", { name: "Usar formato" }));
    await within(painel).findByText("3 colunas passaram a ser dinheiro.");
    // A de antes não reaparece quando a pessoa for conciliar.
    expect(cache.getQueryData(["nomesDeColuna", "de antes"])).toBeUndefined();
});

it("se a parecida foi excluída, diz isso e sugere a que o servidor achar agora", async () => {
    comParecida();
    const { usuario } = await abrir();
    await screen.findByText(FRASE);
    servidor.bases = servidor.bases.filter((b) => b.id !== 3);
    vi.mocked(getBaseParecida).mockResolvedValue(resposta({ data: { id: 4, nome: null, periodo: null } }));
    await usuario.click(usarODela()!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível trocar o formato: A base escolhida não existe mais.");
    expect(screen.getByText("Tem as mesmas colunas de Base 4.")).toBeInTheDocument();
});

it("quem sai e volta não encontra o resultado de uma cópia que já viu terminar", async () => {
    comParecida(1);
    const { usuario } = await abrir();
    await usuario.click(await screen.findByRole("button", { name: "Usar o formato dela" }));
    await screen.findByText("1 coluna passou a ser dinheiro.");
    await usuario.click(screen.getByRole("button", { name: "Ir para outra tela" }));
    await usuario.click(screen.getByRole("button", { name: "Abrir a base" }));
    await planilha();
    expect(screen.queryByText("1 coluna passou a ser dinheiro.")).not.toBeInTheDocument();
});

it("marcar as colunas à mão refaz a pergunta: pode não haver mais o que copiar", async () => {
    comParecida();
    const { usuario } = await abrir();
    await screen.findByText(FRASE);
    vi.mocked(getBaseParecida).mockResolvedValue(resposta({ data: null }));
    await escolher(usuario, "ICMS", "menuitemcheckbox", "Mostrar como dinheiro");
    await waitFor(() => expect(usarODela()).not.toBeInTheDocument());
});

// ---------------------------------------------------------------- excluir e não existir

it.each([
    ["da lista", ["/", { pathname: "/bases", search: "?nome=razao" }, { pathname: "/bases/1", state: { daLista: true } }], "/bases?nome=razao"],
    ["de outro lugar", ["/", "/bases/1"], "/bases"],
] as Array<[string, Entrada[], string]>)("depois de excluir, volta para a lista, para quem veio %s", async (_, historico, destino) => {
    let chegar = () => {};
    codigoDaLista = new Promise((chegou) => (chegar = chegou));
    const { usuario } = await abrir(historico);
    await pedir(usuario, "Excluir base");
    const dialogo = await screen.findByRole("alertdialog", { name: "Excluir Razão 223?" });
    vi.mocked(getBase).mockClear();
    await usuario.click(within(dialogo).getByRole("button", { name: "Excluir base" }));
    await waitFor(() => expect(endereco()).toBe(destino));
    // O React guarda, escondida, a tela de que se saiu até o código da outra chegar, e esta ainda perguntaria pela base.
    expect(screen.queryByRole("heading", { level: 1, hidden: true })).not.toBeInTheDocument();
    chegar();
    expect(await screen.findByText("A lista")).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(toast.success).mock.calls).toEqual([["Base excluída"]]));
    // Ninguém pergunta por ela depois de excluída.
    expect(getBase).not.toHaveBeenCalled();
});

it.each(["/bases/99", "/bases/abc", "/bases/0", "/bases/1.5", "/bases/99999999999999999999"])("%s não existe, e a tela leva à lista", async (rota) => {
    montar([rota]);
    expect(await screen.findByRole("heading", { level: 1, name: "Esta base não existe mais" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir para Bases" })).toHaveAttribute("href", "/bases");
    if (rota !== "/bases/99") expect(getBase).not.toHaveBeenCalled();
});

it.each<[string, (usuario: Usuario) => Promise<void>]>([
    ["marcar dinheiro", (u) => escolher(u, "ICMS", "menuitemcheckbox", "Mostrar como dinheiro")],
    ["trocar a coluna de valor", (u) => escolher(u, "ICMS", "menuitemradio", "Coluna de valor da base")],
    ["criar uma cópia", (u) => escolher(u, "ICMS", "menuitem", "Criar cópia sem sinal")],
    [
        "ler de novo",
        async (u) => {
            await pedir(u, "Ler o arquivo de novo");
            await u.click(await screen.findByRole("button", { name: "Ler de novo" }));
        },
    ],
    ["renomear", async (u) => u.type(within(await abrirRenomear(u)).getByRole("textbox", { name: "Nome" }), "Outra{Enter}")],
])("excluída em outra janela: ao %s, a tela diz que ela não existe mais", async (_, agir) => {
    const { usuario } = await abrir();
    servidor.bases = [LIVRO];
    await agir(usuario);
    expect(await screen.findByRole("heading", { level: 1, name: "Esta base não existe mais" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("quando a lista se atualiza sem ela, a tela percebe", async () => {
    const { cache } = await abrir();
    servidor.bases = [LIVRO];
    await act(() => cache.refetchQueries({ queryKey: ["bases"], exact: true }));
    expect(await screen.findByRole("heading", { level: 1, name: "Esta base não existe mais" })).toBeInTheDocument();
});

it("outra falha ao abrir diz o motivo e deixa tentar de novo", async () => {
    vi.mocked(fetchBases).mockResolvedValue(resposta({ data: [], total: 0 }));
    vi.mocked(getBase).mockRejectedValueOnce(recusa(500, "banco fechado"));
    const { usuario } = montar();
    expect(await screen.findByRole("heading", { level: 1, name: "Não foi possível abrir a base" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("O app respondeu: banco fechado");
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await planilha();
});
