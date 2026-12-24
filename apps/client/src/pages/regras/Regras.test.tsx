import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "next-themes";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Rotas } from "@/App";
import { novoQueryClient } from "@/lib/queryClient";
import api from "@/services/api";

vi.mock("@/services/api", () => ({ API_BASE_URL: "/api", default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

// ---------------------------------------------------------------- o backend de mentira

type Registro = { id: number } & Record<string, unknown>;
const base = (id: number, tipo: BaseType, nome: string, periodo: string | null, campos: Partial<Base> = {}): Base => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return { id, tipo, nome, periodo, periodoChave: ano ? `${ano}-${mes}` : null, tabela_sqlite: `base_${id}`, rowCount: 10, ...campos };
};
const colunas = (nomes: Record<string, string>): BaseColumn[] =>
    Object.entries(nomes).map(([sqlite_name, excel_name], i) => ({ id: i + 1, col_index: i + 1, excel_name, sqlite_name }) as BaseColumn);

const DO_RAZAO = { documento: "Documento", estorno_c: "Estorno c/", valor: "Valor" };
const ESTORNO = { id: 20, nome: "Estorno por documento", base_id: 2, coluna_a: "estorno_c", coluna_b: "documento", coluna_soma: "valor", limite_zero: 0.05, ativa: 1, usos: 3 };
const ANTIGO = { ...ESTORNO, id: 21, nome: "Estorno antigo", ativa: 0, usos: 1 };
const CANCELAMENTO = { id: 30, nome: "Notas canceladas", base_id: 4, coluna_indicador: "situacao", valor_cancelado: "Cancelada", valor_nao_cancelado: "Normal", ativa: 1, usos: 0 };

type Pedido = { metodo: "get" | "post" | "put" | "delete"; url: string; corpo?: unknown };
let servidor: {
    bases: Base[];
    colunas: Record<number, BaseColumn[]>;
    /** Pelo endereço da lista. */
    listas: Record<string, Registro[]>;
    pedidos: Pedido[];
    /** Antes de responder: pode demorar ou recusar. */
    antes: (pedido: Pedido) => unknown;
};
const recusa = (status: number, error?: string) => Object.assign(new Error("recusado"), { response: { status, data: { error } } });
const COM_ENVELOPE = ["/bases/subtypes", "/keys-pairs"];

async function atender(pedido: Pedido): Promise<{ data: unknown }> {
    const { metodo, url, corpo } = pedido;
    servidor.pedidos.push(pedido);
    await servidor.antes(pedido);
    if (url === "/license/status") return { data: { status: "active", expiresAt: null } };
    if (url === "/bases") return { data: { data: servidor.bases, total: servidor.bases.length } };
    const deColunas = /^\/bases\/(\d+)\/columns$/.exec(url);
    if (deColunas) return { data: { data: servidor.colunas[Number(deColunas[1])] ?? [] } };
    const caminho = Object.keys(servidor.listas).find((c) => url === c || url.startsWith(`${c}/`));
    if (!caminho) return { data: { data: [], total: 0, totalPages: 0 } };

    const lista = servidor.listas[caminho];
    const responder = (dados: unknown) => ({ data: COM_ENVELOPE.includes(caminho) ? { data: dados } : dados });
    if (url === caminho && metodo === "get") return responder(lista);
    if (metodo === "post") {
        const novo = { id: 100 + lista.length, ...(corpo as object) };
        servidor.listas[caminho] = [novo, ...lista];
        return responder(novo);
    }
    const id = Number(url.slice(caminho.length + 1));
    const achado = lista.find((r) => r.id === id);
    if (metodo === "delete") {
        servidor.listas[caminho] = lista.filter((r) => r.id !== id);
        return { data: "" };
    }
    if (!achado) throw recusa(404, "Not found");
    if (metodo === "get") return responder(achado);
    // Como o de verdade: quantas conciliações a usam só vem na lista.
    const { usos: _, ...mudado } = { usos: 0, ...achado, ...(corpo as object) };
    servidor.listas[caminho] = lista.map((r) => (r.id === id ? { ...r, ...mudado } : r));
    return responder(mudado);
}
const enviados = (metodo: Pedido["metodo"]) => servidor.pedidos.filter((p) => p.metodo === metodo && p.url !== "/maintenance/cleanup");
const mudarNoServidor = (caminho: string, id: number, campos: object) => {
    servidor.listas[caminho] = servidor.listas[caminho].map((r) => (r.id === id ? { ...r, ...campos } : r));
};

/** O servidor só atende estes pedidos quando o teste manda. */
function segurar(quais: (pedido: Pedido) => boolean) {
    let soltar!: () => void;
    const espera = new Promise<void>((ok) => {
        soltar = ok;
    });
    servidor.antes = (pedido) => (quais(pedido) ? espera : undefined);
    return () => act(async () => soltar());
}

beforeEach(() => {
    localStorage.clear();
    servidor = {
        bases: [
            base(1, "CONTABIL", "Razão 223", "10/2025"),
            base(2, "CONTABIL", "Razão 223", "11/2025"),
            base(3, "CONTABIL", "Balancete", "12/2025"),
            base(4, "FISCAL", "Livro de Entradas", "10/2025"),
            base(6, "FISCAL", "Livro de Entradas", "11/2025"),
        ],
        colunas: {
            1: colunas(DO_RAZAO),
            2: colunas(DO_RAZAO),
            3: colunas({ documento: "Nº do documento", montante: "Montante" }),
            4: colunas({ situacao: "Situação", valor: "Valor Contábil" }),
            6: colunas({ situacao: "Situação", valor: "Valor Contábil" }),
        },
        listas: {
            "/configs/conciliacao": [{ id: 11, nome: "Razão 224 x Livro" }, { id: 10, nome: "Razão 223 x Livro" }],
            "/configs/estorno": [ANTIGO, ESTORNO],
            "/configs/cancelamento": [CANCELAMENTO],
            "/configs/mapeamento": [{ id: 40, nome: "Entradas para Razão" }],
            "/keys-pairs": [{ id: 50, nome: "Nota e valor" }],
            "/bases/subtypes": [
                { id: 60, name: "Razão", bases: 3, chaves: 2 },
                { id: 61, name: "Entradas", bases: 1, chaves: 0 },
                { id: 62, name: "Sem uso", bases: 0, chaves: 0 },
            ],
        },
        pedidos: [],
        antes: () => undefined,
    };
    vi.mocked(api.get).mockImplementation((url) => atender({ metodo: "get", url }) as never);
    vi.mocked(api.post).mockImplementation((url, corpo) => atender({ metodo: "post", url, corpo }) as never);
    vi.mocked(api.put).mockImplementation((url, corpo) => atender({ metodo: "put", url, corpo }) as never);
    vi.mocked(api.delete).mockImplementation((url) => atender({ metodo: "delete", url }) as never);
});
afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------- a tela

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
const endereco = () => screen.getByTestId("endereco").textContent;

function montar(rota: string) {
    const cache = novoQueryClient();
    const tela = render(
        <ThemeProvider attribute="class">
            <QueryClientProvider client={cache}>
                <MemoryRouter initialEntries={["/bases", rota]}>
                    <Endereco />
                    <Rotas />
                </MemoryRouter>
            </QueryClientProvider>
        </ThemeProvider>,
    );
    return { usuario: userEvent.setup(), cache, sair: tela.unmount };
}
/** Espera também as bases e as colunas da regra. */
async function abrir(rota: string) {
    const tela = montar(rota);
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    await waitFor(() => expect(tela.cache.isFetching()).toBe(0));
    return tela;
}
const voltarParaAJanela = async (cache: ReturnType<typeof novoQueryClient>) => {
    await act(async () => {
        window.dispatchEvent(new Event("visibilitychange"));
        await Promise.resolve();
    });
    await waitFor(() => expect(cache.isFetching()).toBe(0));
};

const lista = () => screen.getByRole("navigation", { name: "Regras" });
const grupo = (nome: string) => within(lista()).getByRole("region", { name: nome });
const nomesEm = (nome: string) => within(within(grupo(nome)).getByRole("list")).getAllByRole("link").map((a) => a.textContent);
const naLista = (nome: string | RegExp) => within(lista()).getByRole("link", { name: nome });
const titulo = () => screen.getByRole("heading", { level: 1 }).textContent;
const campo = (nome: string) => screen.getByRole("combobox", { name: nome });
const texto = (nome: string) => screen.getByRole("textbox", { name: nome });
const salvar = () => screen.getByRole("button", { name: "Salvar" });
const situacao = () => within(salvar().closest("header")!).getByRole("status").textContent;
const dialogo = () => screen.getByRole("alertdialog");
const semDialogo = () => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

type Usuario = ReturnType<typeof userEvent.setup>;
const opcoesDe = async (usuario: Usuario, nome: string) => {
    await usuario.click(campo(nome));
    const textos = (await screen.findAllByRole("option")).map((o) => o.textContent);
    await usuario.keyboard("{Escape}");
    return textos;
};
const escolher = async (usuario: Usuario, nome: string, opcao: string) => {
    await usuario.click(campo(nome));
    await usuario.click(await screen.findByRole("option", { name: opcao }));
};
const escrever = async (usuario: Usuario, nome: string, novo: string) => {
    await usuario.clear(texto(nome));
    if (novo) await usuario.type(texto(nome), novo);
};

const BASE = "Base da regra, contábil";
const ESTORNADO = "Documento estornado, contábil";
const NUMERO = "Número do documento, contábil";
const VALOR = "Valor, contábil";

// ---------------------------------------------------------------- 1. a lista

it("a lista mostra os seis grupos na ordem, cada um com o seu criar", async () => {
    await abrir("/regras/estorno/20");
    expect(within(lista()).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
        "Conciliação",
        "Estorno",
        "Cancelamento",
        "Mapeamento",
        "Chaves",
        "Subtipos",
    ]);
    const criar = within(lista()).getAllByRole("link", { name: /^Criar/ });
    expect(criar.map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([
        ["Criar regra de conciliação", "/configs/conciliacao/new"],
        ["Criar regra de estorno", "/regras/estorno/nova"],
        ["Criar regra de cancelamento", "/regras/cancelamento/nova"],
        ["Criar mapeamento", "/configs/mapeamento/new"],
        ["Criar par de chaves", "/configs/key-pairs"],
        ["Criar subtipo", "/regras/subtipos/nova"],
    ]);
});

it("os tipos que ainda não mudaram abrem as telas antigas, da lista e do endereço", async () => {
    const { usuario, sair } = await abrir("/regras/estorno/20");
    expect(naLista("Razão 223 x Livro")).toHaveAttribute("href", "/configs/conciliacao/10");
    expect(naLista("Entradas para Razão")).toHaveAttribute("href", "/configs/mapeamento/40");
    await usuario.click(naLista("Nota e valor"));
    expect(endereco()).toBe("/configs/key-pairs");
    await waitFor(() => expect(titulo()).toMatch(/chaves/i));
    sair();

    montar("/regras/mapeamento/40");
    await waitFor(() => expect(endereco()).toBe("/configs/mapeamento/40"));
});

it("a regra aberta fica marcada, a inativa diz isso em texto, e os nomes vêm em ordem", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    expect(nomesEm("Estorno")).toEqual(["Estorno antigo, inativa", "Estorno por documento"]);
    expect(nomesEm("Conciliação")).toEqual(["Razão 223 x Livro", "Razão 224 x Livro"]);
    expect(within(lista()).getAllByRole("link", { current: "page" })).toEqual([naLista("Estorno por documento")]);

    await usuario.click(naLista("Criar regra de estorno"));
    expect(within(lista()).getAllByRole("link", { current: "page" })).toEqual([naLista("Criar regra de estorno")]);
});

it("grupo sem nada diz isso numa linha", async () => {
    servidor.listas["/configs/cancelamento"] = [];
    servidor.listas["/keys-pairs"] = [];
    await abrir("/regras/estorno/20");
    expect(within(grupo("Cancelamento")).getByText("Nenhuma regra de cancelamento.")).toBeInTheDocument();
    expect(within(grupo("Chaves")).getByText("Nenhum par de chaves.")).toBeInTheDocument();
});

it("duas de mesmo nome dizem quando cada uma foi criada", async () => {
    servidor.listas["/configs/estorno"] = [
        { ...ESTORNO, created_at: "2025-11-03 10:00:00" },
        { ...ESTORNO, id: 22, created_at: "2025-12-04 10:00:00" },
    ];
    await abrir("/regras/estorno/20");
    expect(nomesEm("Estorno")).toEqual(["Estorno por documento, criada em 03/11/2025", "Estorno por documento, criada em 04/12/2025"]);
});

it("regra gravada sem nome aparece como em Nova conciliação, na lista e no título", async () => {
    servidor.listas["/configs/cancelamento"] = [{ ...CANCELAMENTO, nome: "" }];
    await abrir("/regras/cancelamento/30");
    expect(nomesEm("Cancelamento")).toEqual(["Regra 30"]);
    expect(titulo()).toBe("Regra 30");
    expect(texto("Nome")).toHaveValue("");
});

it("se um grupo não carrega, só ele diz isso, e tenta de novo", async () => {
    let falhar = true;
    servidor.antes = ({ url }) => {
        if (falhar && url === "/configs/mapeamento") throw recusa(500, "banco ocupado");
    };
    const { usuario } = await abrir("/regras/estorno/20");
    expect(within(grupo("Mapeamento")).getByText("Não foi possível carregar: banco ocupado")).toBeInTheDocument();
    expect(titulo()).toBe("Estorno por documento");
    falhar = false;
    await usuario.click(within(grupo("Mapeamento")).getByRole("button", { name: "Tentar de novo" }));
    expect(await within(grupo("Mapeamento")).findByRole("link", { name: "Entradas para Razão" })).toBeInTheDocument();
});

// ---------------------------------------------------------------- 2. endereços

it.each([
    ["/configs/estorno/20", "/regras/estorno/20"],
    ["/configs/estorno/new", "/regras/estorno/nova"],
    ["/configs/estorno", "/regras/estorno/21"],
    ["/configs/cancelamento/30", "/regras/cancelamento/30"],
    ["/configs/cancelamento/new", "/regras/cancelamento/nova"],
    ["/configs/cancelamento", "/regras/cancelamento/30"],
    ["/configs/subtypes", "/regras/subtipos/61"],
])("%s leva a %s", async (antigo, novo) => {
    await abrir(antigo);
    expect(endereco()).toBe(novo);
});

it("tipo sem nenhuma regra convida a criar a primeira", async () => {
    servidor.listas["/configs/estorno"] = [];
    const { usuario } = montar("/regras/estorno");
    expect(await screen.findByRole("heading", { level: 1, name: "Ainda não há regra de estorno" })).toBeInTheDocument();
    expect(screen.getByText("Marca os lançamentos que outro documento zera.")).toBeInTheDocument();
    await usuario.click(within(screen.getByRole("region", { name: "Regra aberta" })).getByRole("link", { name: "Criar regra de estorno" }));
    expect(endereco()).toBe("/regras/estorno/nova");
    expect(titulo()).toBe("Nova regra de estorno");
});

it.each([
    ["/regras/impostos", "Este tipo de regra não existe"],
    ["/regras/impostos/3", "Este tipo de regra não existe"],
    ["/regras/estorno/999", "Esta regra não existe mais"],
    ["/regras/estorno/abc", "Esta regra não existe mais"],
    ["/regras/subtipos/999", "Este subtipo não existe mais"],
])("%s diz que não existe, com a lista ao lado", async (rota, dito) => {
    montar(rota);
    expect(await screen.findByRole("heading", { level: 1, name: dito })).toBeInTheDocument();
    expect(await within(lista()).findByRole("link", { name: "Estorno por documento" })).toBeInTheDocument();
});

it("se a lista do tipo não carrega, a regra também não, e tentar de novo abre", async () => {
    let falhar = true;
    servidor.antes = ({ url }) => {
        if (falhar && url === "/configs/estorno") throw recusa(500, "banco ocupado");
    };
    const { usuario } = montar("/regras/estorno/20");
    const aberta = await screen.findByRole("region", { name: "Regra aberta" });
    expect(await within(aberta).findByRole("alert")).toHaveTextContent("O app respondeu: banco ocupado");
    falhar = false;
    await usuario.click(within(aberta).getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Estorno por documento" })).toBeInTheDocument();
});

it("quem vem de Nova conciliação criar uma regra volta para o que preencheu", async () => {
    servidor.listas["/configs/estorno"] = [];
    const { usuario } = montar("/conciliacoes/new?a=2&b=6");
    await screen.findByRole("textbox", { name: "Nome" }, { timeout: 5_000 });
    await escrever(usuario, "Nome", "Fechamento de novembro");
    await usuario.click(screen.getByRole("link", { name: "Criar regra de estorno" }));
    expect(endereco()).toBe("/regras/estorno/nova");
    const voltar = await screen.findByRole("button", { name: "Voltar para a nova conciliação" });
    expect(screen.getByText("A nova conciliação ficou como você deixou.")).toBeInTheDocument();

    await escrever(usuario, "Nome", "Por documento");
    await escolher(usuario, BASE, "Razão 223, 11/2025");
    await escolher(usuario, ESTORNADO, "Estorno c/");
    await escolher(usuario, NUMERO, "Documento");
    await escolher(usuario, VALOR, "Valor");
    await usuario.click(salvar());
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/100"));
    // Andar pela lista não perde o caminho de volta.
    await usuario.click(naLista("Notas canceladas"));
    await usuario.click(naLista("Notas canceladas"));
    expect(voltar).toBeInTheDocument();
    await usuario.click(voltar);

    expect(await screen.findByRole("textbox", { name: "Nome" })).toHaveValue("Fechamento de novembro");
    expect(endereco()).toContain("/conciliacoes/new?a=2&b=6");
    expect(screen.getByRole("combobox", { name: "Regra de estorno" })).toHaveTextContent("Por documento");
}, 20_000);

it("quem abre Regras sem vir de lá não vê o caminho de volta", async () => {
    await abrir("/regras/estorno/20");
    expect(screen.queryByRole("button", { name: "Voltar para a nova conciliação" })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- 3. a regra no T

it("estorno: só o lado contábil se escolhe, e o fiscal diz por quê", async () => {
    await abrir("/regras/estorno/20");
    expect(titulo()).toBe("Estorno por documento");
    expect(texto("Nome")).toHaveValue("Estorno por documento");
    const doRotulo = screen.getAllByRole("combobox").map((c) => [c.getAttribute("aria-label"), c.textContent]);
    expect(doRotulo).toEqual([
        [BASE, "Razão 223, 11/2025"],
        [ESTORNADO, "Estorno c/"],
        [NUMERO, "Documento"],
        [VALOR, "Valor"],
    ]);
    expect(screen.getByText("O estorno só olha a base contábil")).toBeInTheDocument();
    expect(screen.getByText("de onde vêm as colunas")).toBeInTheDocument();
    expect(screen.getByText("a soma tem que zerar")).toBeInTheDocument();
});

it("cancelamento: só o lado fiscal se escolhe, e o contábil diz por quê", async () => {
    await abrir("/regras/cancelamento/30");
    expect(screen.getAllByRole("combobox").map((c) => [c.getAttribute("aria-label"), c.textContent])).toEqual([
        ["Base da regra, fiscal", "Livro de Entradas, 10/2025"],
        ["Coluna que indica, fiscal", "Situação"],
    ]);
    expect(texto("Nota cancelada, fiscal")).toHaveValue("Cancelada");
    expect(texto("Nota válida, fiscal")).toHaveValue("Normal");
    expect(screen.getByText("O cancelamento só olha a base fiscal")).toBeInTheDocument();
    expect(screen.getByText("outro valor gera aviso")).toBeInTheDocument();
});

// ---------------------------------------------------------------- 4. as bases da regra

it("só entram as bases lidas do lado da regra, da mais nova à mais antiga, cada uma com o período", async () => {
    servidor.bases.push(base(7, "CONTABIL", "Nunca lida", "01/2026", { tabela_sqlite: null }), base(8, "CONTABIL", "Avulsa", null));
    const { usuario, sair } = await abrir("/regras/estorno/20");
    expect(await opcoesDe(usuario, BASE)).toEqual(["Balancete, 12/2025", "Razão 223, 11/2025", "Razão 223, 10/2025", "Avulsa, Sem período"]);
    sair();
    const outra = await abrir("/regras/cancelamento/30");
    expect(await opcoesDe(outra.usuario, "Base da regra, fiscal")).toEqual(["Livro de Entradas, 11/2025", "Livro de Entradas, 10/2025"]);
});

it.each([
    ["excluída", { base_id: 99 }, "Base excluída", /^A base desta regra foi excluída\. A regra continua valendo\./],
    ["de outro lado", { base_id: 4, coluna_a: "situacao" }, "Livro de Entradas, 10/2025", /^Esta base é fiscal, e o estorno só olha a contábil\./],
    ["nunca lida", { base_id: 7 }, "Nunca lida, 01/2026", /^O arquivo desta base ainda não foi lido\./],
])("regra antiga com a base %s abre, mostra o que tem e diz o que há ao lado do campo", async (_, campos, mostrada, dito) => {
    servidor.bases.push(base(7, "CONTABIL", "Nunca lida", "01/2026", { tabela_sqlite: null }));
    mudarNoServidor("/configs/estorno", 20, campos);
    const { usuario } = await abrir("/regras/estorno/20");
    expect(campo(BASE)).toHaveTextContent(mostrada);
    expect(campo(BASE)).toHaveAccessibleDescription(dito);
    // Sem a base, sobra o nome interno.
    expect(campo(ESTORNADO)).toHaveTextContent("coluna_a" in campos ? "Situação" : "estorno_c");

    // O que já estava assim não impede de mudar outra coisa.
    await usuario.click(screen.getByRole("checkbox", { name: "Regra ativa" }));
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(enviados("put")).toHaveLength(1);
    expect(enviados("put")[0].corpo).toMatchObject({ base_id: campos.base_id, ativa: false });
});

it("sem nenhuma base lida do lado, diz isso e leva a Bases", async () => {
    servidor.bases = servidor.bases.filter((b) => b.tipo === "FISCAL");
    await abrir("/regras/estorno/nova");
    expect(screen.getByText(/Nenhuma base contábil foi lida ainda\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir para Bases" })).toHaveAttribute("href", "/bases");
});

// ---------------------------------------------------------------- 5. trocar a base

it("trocar a base mantém a coluna que existe na nova e avisa das outras, sem apagar a escolha", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    await escolher(usuario, BASE, "Balancete, 12/2025");
    await waitFor(() => expect(campo(NUMERO)).toHaveTextContent("Nº do documento"));
    expect(campo(NUMERO)).not.toHaveAttribute("aria-invalid");
    for (const [rotulo, antes] of [[ESTORNADO, "Estorno c/"], [VALOR, "Valor"]]) {
        expect(campo(rotulo)).toHaveTextContent(antes);
        expect(campo(rotulo)).toHaveAttribute("aria-invalid", "true");
        expect(campo(rotulo)).toHaveAccessibleDescription(`Esta base não tem a coluna ${antes}. Escolha outra.`);
    }

    await usuario.click(salvar());
    expect(enviados("put")).toHaveLength(0);
    expect(campo(ESTORNADO)).toHaveFocus();

    await escolher(usuario, VALOR, "Montante");
    expect(campo(VALOR)).not.toHaveAttribute("aria-invalid");
    // Voltar à base de antes volta a servir.
    await escolher(usuario, BASE, "Razão 223, 11/2025");
    await waitFor(() => expect(campo(ESTORNADO)).not.toHaveAttribute("aria-invalid"));
    expect(campo(VALOR)).toHaveAccessibleDescription("Esta base não tem a coluna Montante. Escolha outra.");
});

it("se as colunas não carregam, diz isso no campo da base e não salva sem conferir", async () => {
    let falhar = true;
    servidor.antes = ({ url }) => {
        if (falhar && url === "/bases/3/columns") throw recusa(500, "banco ocupado");
    };
    const { usuario } = await abrir("/regras/estorno/20");
    await escolher(usuario, BASE, "Balancete, 12/2025");
    await waitFor(() => expect(campo(BASE)).toHaveAccessibleDescription(/^Não foi possível carregar as colunas: banco ocupado/));
    await usuario.click(salvar());
    expect(enviados("put")).toHaveLength(0);
    expect(campo(ESTORNADO)).toHaveTextContent("Estorno c/");
    falhar = false;
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(campo(NUMERO)).toHaveTextContent("Nº do documento"));
});

it("enquanto as bases e as colunas não chegam, os campos dizem que estão carregando", async () => {
    const soltarTudo = segurar(({ url }) => url === "/bases" || /columns$/.test(url));
    const { usuario } = montar("/regras/estorno/20");
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    for (const nome of [BASE, ESTORNADO, NUMERO, VALOR]) expect(campo(nome)).toHaveTextContent(/^Carregando$/);
    await soltarTudo();
    await waitFor(() => expect(campo(BASE)).toHaveTextContent("Razão 223, 11/2025"));
    await waitFor(() => expect(campo(ESTORNADO)).toHaveTextContent("Estorno c/"));

    // Na troca, a coluna que já tem título conhecido continua com ele.
    const soltar = segurar(({ url }) => /columns$/.test(url));
    await escolher(usuario, BASE, "Balancete, 12/2025");
    expect(campo(ESTORNADO)).toHaveTextContent("Estorno c/");
    await soltar();
    await waitFor(() => expect(campo(NUMERO)).toHaveTextContent("Nº do documento"));
});

it("regra nova: enquanto as bases não chegam, o campo diz isso em vez de pedir a escolha", async () => {
    const soltar = segurar(({ url }) => url === "/bases");
    montar("/regras/estorno/nova");
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    expect(campo(BASE)).toHaveTextContent("Carregando");
    await soltar();
    await waitFor(() => expect(campo(BASE)).toHaveTextContent("Escolha a base"));
    expect(campo(ESTORNADO)).toHaveTextContent("Escolha a base antes");
});

it("se as colunas nunca chegaram, o campo não mostra o nome interno", async () => {
    servidor.antes = ({ url }) => {
        if (/columns$/.test(url)) throw recusa(500, "banco ocupado");
    };
    await abrir("/regras/estorno/20");
    await waitFor(() => expect(campo(BASE)).toHaveAccessibleDescription(/^Não foi possível carregar as colunas/));
    expect(campo(ESTORNADO)).toHaveTextContent("Não carregou");
});

it("base com 200 colunas: a escolha tem busca, sem ligar para acento", async () => {
    servidor.colunas[2] = colunas({ ...DO_RAZAO, ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`c${i}`, `Histórico ${i}`])) });
    const { usuario } = await abrir("/regras/estorno/20");
    await usuario.click(campo(VALOR));
    await usuario.type(await screen.findByPlaceholderText("Pesquisar..."), "historico 199");
    await usuario.click(screen.getByRole("option", { name: "Histórico 199" }));
    expect(campo(VALOR)).toHaveTextContent("Histórico 199");
});

it("colunas de mesmo título dizem o lugar de cada uma na planilha", async () => {
    servidor.colunas[2] = colunas({ ...DO_RAZAO, valor_2: "Valor" });
    const { usuario } = await abrir("/regras/estorno/20");
    expect(await opcoesDe(usuario, VALOR)).toEqual(["Documento", "Estorno c/", "Valor, coluna C", "Valor, coluna D"]);
});

// ---------------------------------------------------------------- 6. o que vai no pedido

it("salvar estorno manda os campos de sempre, e o limite que estava gravado", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    await escrever(usuario, "Nome", "  Por documento ");
    await escolher(usuario, NUMERO, "Valor");
    expect(situacao()).toBe("Mudanças não salvas");
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(enviados("put")).toEqual([
        {
            metodo: "put",
            url: "/configs/estorno/20",
            corpo: { nome: "Por documento", coluna_a: "estorno_c", coluna_b: "valor", coluna_soma: "valor", limite_zero: 0.05, base_id: 2, ativa: true },
        },
    ]);
    expect(titulo()).toBe("Por documento");
    expect(texto("Nome")).toHaveValue("Por documento");
    expect(naLista("Por documento")).toHaveAttribute("aria-current", "page");
    // O foco não sai do lugar.
    expect(salvar()).toHaveFocus();
});

it("regra nova de cancelamento: os campos de sempre, e a tela continua nela", async () => {
    const { usuario } = await abrir("/regras/cancelamento/nova");
    expect(screen.queryByRole("button", { name: "Excluir" })).not.toBeInTheDocument();
    await escrever(usuario, "Nome", "Pela situação");
    await escolher(usuario, "Base da regra, fiscal", "Livro de Entradas, 11/2025");
    await escolher(usuario, "Coluna que indica, fiscal", "Situação");
    await escrever(usuario, "Nota cancelada, fiscal", "Cancelada, Anulada");
    await escrever(usuario, "Nota válida, fiscal", "Normal");
    await usuario.click(salvar());
    await waitFor(() => expect(endereco()).toBe("/regras/cancelamento/101"));
    expect(enviados("post").at(-1)).toEqual({
        metodo: "post",
        url: "/configs/cancelamento",
        corpo: { nome: "Pela situação", coluna_indicador: "situacao", valor_cancelado: "Cancelada, Anulada", valor_nao_cancelado: "Normal", base_id: 6, ativa: true },
    });
    expect(titulo()).toBe("Pela situação");
    expect(situacao()).toBe("Tudo salvo");
    expect(salvar()).toHaveFocus();
    expect(screen.getByRole("button", { name: "Excluir" })).toBeInTheDocument();

    // Outra nova começa em branco.
    await usuario.click(naLista("Criar regra de cancelamento"));
    expect(titulo()).toBe("Nova regra de cancelamento");
    expect(texto("Nome")).toHaveValue("");
});

it("estorno novo vai com o limite zero", async () => {
    const { usuario } = await abrir("/regras/estorno/nova");
    await escrever(usuario, "Nome", "Por documento");
    await escolher(usuario, BASE, "Razão 223, 11/2025");
    await escolher(usuario, ESTORNADO, "Estorno c/");
    await escolher(usuario, NUMERO, "Documento");
    await escolher(usuario, VALOR, "Valor");
    await usuario.click(salvar());
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/102"));
    expect(enviados("post").at(-1)!.corpo).toEqual({
        nome: "Por documento", coluna_a: "estorno_c", coluna_b: "documento", coluna_soma: "valor", limite_zero: 0, base_id: 2, ativa: true,
    });
});

it("ativa ou não, a caixa diz o efeito", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    const ativa = screen.getByRole("checkbox", { name: "Regra ativa" });
    expect(ativa).toBeChecked();
    expect(ativa).toHaveAccessibleDescription("Aparece em Nova conciliação");
    await usuario.click(ativa);
    expect(ativa).toHaveAccessibleDescription("Não aparece em Nova conciliação");
    await usuario.click(salvar());
    await waitFor(() => expect(nomesEm("Estorno")).toContain("Estorno por documento, inativa"));
});

// ---------------------------------------------------------------- 7. uso e exclusão

it.each([
    [3, "Usada em 3 conciliações. Mudanças valem a partir da próxima."],
    [1, "Usada em 1 conciliação. Mudanças valem a partir da próxima."],
    [0, "Ainda não foi usada em nenhuma conciliação."],
])("com %i usos: %s", async (usos, frase) => {
    mudarNoServidor("/configs/estorno", 20, { usos });
    await abrir("/regras/estorno/20");
    expect(screen.getByText(frase)).toBeInTheDocument();
});

it("excluir diz o que acontece com as conciliações, e depois o foco vai para a regra vizinha, na lista", async () => {
    const { usuario } = await abrir("/regras/estorno/21");
    await usuario.click(screen.getByRole("button", { name: "Excluir" }));
    expect(within(dialogo()).getByRole("heading")).toHaveTextContent("Excluir Estorno antigo?");
    expect(dialogo()).toHaveTextContent("Conciliações já feitas não mudam. Se alguma ainda estiver na fila com esta regra, ela não vai rodar.");
    expect(screen.getByRole("button", { name: "Manter" })).toHaveFocus();
    await usuario.click(screen.getByRole("button", { name: "Excluir regra" }));
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/20"));
    expect(enviados("delete")).toEqual([{ metodo: "delete", url: "/configs/estorno/21" }]);
    await waitFor(() => expect(naLista("Estorno por documento")).toHaveFocus());
    expect(nomesEm("Estorno")).toEqual(["Estorno por documento"]);
});

it("excluir a única do tipo leva ao convite, com o foco em criar, na lista", async () => {
    const { usuario } = await abrir("/regras/cancelamento/30");
    await usuario.click(screen.getByRole("button", { name: "Excluir" }));
    expect(dialogo()).toHaveTextContent("Nenhuma conciliação usou esta regra.");
    await usuario.click(screen.getByRole("button", { name: "Excluir regra" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Ainda não há regra de cancelamento" })).toBeInTheDocument();
    await waitFor(() => expect(naLista("Criar regra de cancelamento")).toHaveFocus());
});

it("se não dá para excluir, o diálogo diz por quê e continua aberto", async () => {
    servidor.antes = ({ metodo }) => {
        if (metodo === "delete") throw recusa(500, "banco ocupado");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { usuario } = await abrir("/regras/estorno/20");
    await usuario.click(screen.getByRole("button", { name: "Excluir" }));
    await usuario.click(screen.getByRole("button", { name: "Excluir regra" }));
    expect(await within(dialogo()).findByRole("alert")).toHaveTextContent("Não foi possível excluir: banco ocupado");
    expect(endereco()).toBe("/regras/estorno/20");
});

// ---------------------------------------------------------------- 8. sair com mudança não salva

it.each([
    ["outra regra", () => naLista(/Estorno antigo/), "/regras/estorno/21"],
    ["criar", () => naLista("Criar regra de cancelamento"), "/regras/cancelamento/nova"],
    ["a barra de cima", () => screen.getByRole("link", { name: "Bases" }), "/bases"],
])("com mudança não salva, clicar em %s pergunta antes", async (_, alvo, destino) => {
    const { usuario } = await abrir("/regras/estorno/20");
    await usuario.type(texto("Nome"), " 2");
    await usuario.click(alvo());
    expect(within(dialogo()).getByRole("heading")).toHaveTextContent("Sair sem salvar?");
    expect(endereco()).toBe("/regras/estorno/20");
    const descartar = within(dialogo()).getByRole("button", { name: "Descartar" });
    expect(descartar.querySelector("svg")).toBeNull();

    await usuario.click(within(dialogo()).getByRole("button", { name: "Continuar editando" }));
    await waitFor(semDialogo);
    expect(texto("Nome")).toHaveValue("Estorno por documento 2");

    await usuario.click(alvo());
    await usuario.click(within(dialogo()).getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(endereco()).toBe(destino));
    await waitFor(semDialogo);
    expect(enviados("put")).toHaveLength(0);
});

it.each([
    ["regra gravada", "/regras/estorno/20", "put"],
    ["subtipo novo", "/regras/subtipos/nova", "post"],
])("%s: sair enquanto salva espera o resultado, e segue quando salvou", async (_, de, metodo) => {
    const { usuario } = await abrir(de);
    const soltar = segurar((p) => p.metodo === metodo);
    await usuario.type(texto("Nome"), " 2");
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Salvando"));
    await usuario.click(naLista(/Estorno antigo/));
    expect(within(dialogo()).getByRole("heading")).toHaveTextContent("Sair sem salvar?");
    expect(endereco()).toBe(de);

    await soltar();
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/21"));
    await waitFor(semDialogo);
    await waitFor(() => expect(titulo()).toBe("Estorno antigo"));
    expect(enviados(metodo as Pedido["metodo"])).toHaveLength(1);
});

it("sair enquanto salva, e não salvou: a pergunta continua, e nada se perde", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    let recusar!: () => void;
    servidor.antes = ({ metodo }) => (metodo === "put" ? new Promise((_, falha) => (recusar = () => falha(recusa(500, "banco ocupado")))) : undefined);
    await usuario.type(texto("Nome"), " 2");
    await usuario.click(salvar());
    await waitFor(() => expect(enviados("put")).toHaveLength(1));
    await usuario.click(naLista(/Estorno antigo/));
    await act(async () => recusar());
    expect(await screen.findByText("Não foi possível salvar: banco ocupado")).toBeInTheDocument();
    expect(within(dialogo()).getByRole("heading")).toHaveTextContent("Sair sem salvar?");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Continuar editando" }));
    await waitFor(semDialogo);
    expect(endereco()).toBe("/regras/estorno/20");
    expect(texto("Nome")).toHaveValue("Estorno por documento 2");
});

const fecharJanela = () => {
    const evento = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(evento);
    return evento.defaultPrevented ? "pergunta" : "fecha";
};

it("fechar a janela só pergunta com mudança não salva, e o que volta a ser igual não é mudança", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    expect(fecharJanela()).toBe("fecha");
    await usuario.type(texto("Nome"), "x");
    expect(fecharJanela()).toBe("pergunta");
    await usuario.type(texto("Nome"), "{Backspace} ");
    expect(situacao()).toBe("Tudo salvo");
    expect(fecharJanela()).toBe("fecha");
    await escolher(usuario, BASE, "Razão 223, 10/2025");
    expect(fecharJanela()).toBe("pergunta");
    await escolher(usuario, BASE, "Razão 223, 11/2025");
    await usuario.click(naLista(/Estorno antigo/));
    semDialogo();
    expect(endereco()).toBe("/regras/estorno/21");
});

it("abrir em outra janela, ou clicar na regra já aberta, não pergunta nada", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    await usuario.type(texto("Nome"), "x");
    // O jsdom não abre outra janela.
    window.addEventListener("click", (e) => e.preventDefault(), { once: true });
    fireEvent.click(naLista(/Estorno antigo/), { ctrlKey: true });
    semDialogo();
    await usuario.click(naLista("Estorno por documento"));
    semDialogo();
    expect(texto("Nome")).toHaveValue("Estorno por documentox");
});

it("sem nada para salvar, Salvar diz isso e não manda nada", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    expect(situacao()).toBe("Tudo salvo");
    expect(salvar()).toBeEnabled();
    await usuario.click(salvar());
    expect(situacao()).toBe("Nada mudou, não há o que salvar");
    expect(enviados("put")).toHaveLength(0);
    await usuario.type(texto("Nome"), "x");
    expect(situacao()).toBe("Mudanças não salvas");
});

it("mudada em outra janela, sem nada digitado aqui: a tela acompanha", async () => {
    const { cache } = await abrir("/regras/estorno/20");
    mudarNoServidor("/configs/estorno", 20, { nome: "Outro nome", coluna_b: "valor" });
    await voltarParaAJanela(cache);
    expect(texto("Nome")).toHaveValue("Outro nome");
    expect(campo(NUMERO)).toHaveTextContent("Valor");
    expect(screen.queryByText(/foi mudada em outra janela/)).not.toBeInTheDocument();
});

it("mudada em outra janela, com algo digitado aqui: nada se perde, e a tela diz", async () => {
    const { usuario, cache } = await abrir("/regras/estorno/20");
    await escrever(usuario, "Nome", "O meu nome");
    mudarNoServidor("/configs/estorno", 20, { nome: "Outro nome", limite_zero: 0.1 });
    await voltarParaAJanela(cache);
    expect(texto("Nome")).toHaveValue("O meu nome");
    const recado = screen.getByText(/^Esta regra foi mudada em outra janela/);
    expect(recado).toHaveTextContent("Salvar troca o que foi mudado lá pelo que está aqui.");

    // Dito isso, salvar vale.
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(enviados("put").map((p) => p.corpo)).toEqual([expect.objectContaining({ nome: "O meu nome", limite_zero: 0.1 })]);
    expect(screen.queryByText(/foi mudada em outra janela/)).not.toBeInTheDocument();
});

it("mudada em outra janela sem esta saber: salvar confere antes e diz, em vez de passar por cima", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    await escrever(usuario, "Nome", "O meu nome");
    mudarNoServidor("/configs/estorno", 20, { nome: "Outro nome" });
    await usuario.click(salvar());
    expect(await screen.findByText(/^Esta regra foi mudada em outra janela/)).toBeInTheDocument();
    expect(enviados("put")).toHaveLength(0);
    expect(texto("Nome")).toHaveValue("O meu nome");

    await usuario.click(screen.getByRole("button", { name: "Descartar minhas mudanças" }));
    expect(texto("Nome")).toHaveValue("Outro nome");
    expect(situacao()).toBe("Tudo salvo");
});

it("excluída em outra janela: com algo digitado, salvar cria outra; sem nada, a tela diz", async () => {
    const { usuario, cache } = await abrir("/regras/estorno/20");
    await escrever(usuario, "Nome", "O meu nome");
    servidor.listas["/configs/estorno"] = [ANTIGO];
    await usuario.click(salvar());
    expect(await screen.findByText(/^Esta regra foi excluída em outra janela\. Salvar cria outra com o que está aqui\./)).toBeInTheDocument();
    expect(texto("Nome")).toHaveValue("O meu nome");
    expect(enviados("post").filter((p) => p.url.startsWith("/configs"))).toHaveLength(0);
    await usuario.click(salvar());
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/101"));
    expect(texto("Nome")).toHaveValue("O meu nome");
    expect(situacao()).toBe("Tudo salvo");

    servidor.listas["/configs/estorno"] = [ANTIGO];
    await voltarParaAJanela(cache);
    expect(await screen.findByRole("heading", { level: 1, name: "Esta regra não existe mais" })).toBeInTheDocument();
});

// ---------------------------------------------------------------- 9. subtipos

it("subtipo: diz quem usa, e renomear atualiza tudo o que mostra subtipos", async () => {
    const { usuario, cache } = await abrir("/regras/subtipos/60");
    expect(titulo()).toBe("Razão");
    expect(screen.getByText("Separa bases do mesmo tipo, como razão e balancete.")).toBeInTheDocument();
    expect(screen.getByText("Usado em 3 bases e 2 chaves. O nome novo vale para elas também.")).toBeInTheDocument();
    const invalidar = vi.spyOn(cache, "invalidateQueries");
    await escrever(usuario, "Nome", " Razão geral ");
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(enviados("put")).toEqual([{ metodo: "put", url: "/bases/subtypes/60", corpo: { name: "Razão geral" } }]);
    expect(nomesEm("Subtipos")).toEqual(["Entradas", "Razão geral", "Sem uso"]);
    const chaves = invalidar.mock.calls.map(([filtro]) => filtro?.queryKey?.[0]);
    expect(chaves).toEqual(expect.arrayContaining(["baseSubtypes", "bases", "keys", "keysPairs"]));
});

it.each(["Entradas", " entradas ", "ENTRADAS"])("subtipo com o nome de outro (%j) é recusado no campo", async (nome) => {
    const { usuario } = await abrir("/regras/subtipos/60");
    await escrever(usuario, "Nome", nome);
    await usuario.click(salvar());
    expect(texto("Nome")).toHaveAccessibleDescription("Já existe um subtipo com esse nome: Entradas.");
    expect(texto("Nome")).toHaveFocus();
    expect(enviados("put")).toHaveLength(0);
});

it("o mesmo subtipo pode mudar só as maiúsculas, e o repetido que só o servidor conhece aparece no campo", async () => {
    const { usuario } = await abrir("/regras/subtipos/60");
    await escrever(usuario, "Nome", "RAZÃO");
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));

    servidor.antes = ({ metodo }) => {
        if (metodo === "put") throw recusa(409, "Já existe um subtipo com esse nome: Balancete.");
    };
    await escrever(usuario, "Nome", "Balancete");
    await usuario.click(salvar());
    await waitFor(() => expect(texto("Nome")).toHaveAccessibleDescription("Já existe um subtipo com esse nome: Balancete."));
    expect(texto("Nome")).toHaveFocus();
    await usuario.type(texto("Nome"), " 2");
    expect(texto("Nome")).not.toHaveAttribute("aria-invalid");
});

it.each([
    [60, "3 bases e 2 chaves usam este subtipo e continuam com esse nome."],
    [61, "1 base usa este subtipo e continua com esse nome."],
    [62, "Nenhuma base e nenhuma chave usam este subtipo."],
])("excluir o subtipo %i diz quem o usa: %s", async (id, frase) => {
    const { usuario } = await abrir(`/regras/subtipos/${id}`);
    await usuario.click(screen.getByRole("button", { name: "Excluir" }));
    expect(dialogo()).toHaveTextContent(frase);
    await usuario.click(screen.getByRole("button", { name: "Excluir subtipo" }));
    await waitFor(() => expect(enviados("delete")).toEqual([{ metodo: "delete", url: `/bases/subtypes/${id}` }]));
    await waitFor(() => expect(nomesEm("Subtipos")).toHaveLength(2));
});

it("criar subtipo", async () => {
    const { usuario } = await abrir("/regras/subtipos/nova");
    expect(titulo()).toBe("Novo subtipo");
    await escrever(usuario, "Nome", "Balancete");
    await usuario.keyboard("{Enter}");
    await waitFor(() => expect(endereco()).toBe("/regras/subtipos/103"));
    expect(enviados("post").at(-1)).toEqual({ metodo: "post", url: "/bases/subtypes", corpo: { name: "Balancete" } });
    expect(texto("Nome")).toHaveFocus();
});

// ---------------------------------------------------------------- 10. erros

it("faltando preencher, o primeiro campo recebe o foco e cada um diz o que falta", async () => {
    const { usuario } = await abrir("/regras/estorno/nova");
    expect(situacao()).toBe("");
    await usuario.click(salvar());
    expect(texto("Nome")).toHaveFocus();
    expect(texto("Nome")).toHaveAccessibleDescription("Dê um nome à regra.");
    expect(campo(BASE)).toHaveAccessibleDescription("Escolha a base.");
    // Sem a base não há coluna para escolher: o campo já diz isso, e não vira mais um erro.
    expect(campo(ESTORNADO)).toHaveTextContent("Escolha a base antes");
    expect(campo(ESTORNADO)).not.toHaveAttribute("aria-invalid");
    expect(enviados("post").filter((p) => p.url.startsWith("/configs"))).toHaveLength(0);

    await escrever(usuario, "Nome", "Nova");
    expect(texto("Nome")).not.toHaveAttribute("aria-invalid");
    await usuario.click(salvar());
    expect(campo(BASE)).toHaveFocus();
    await escolher(usuario, BASE, "Razão 223, 11/2025");
    await waitFor(() => expect(campo(ESTORNADO)).toBeEnabled());
    await usuario.click(salvar());
    expect(campo(ESTORNADO)).toHaveFocus();
    expect(campo(ESTORNADO)).toHaveAccessibleDescription("Escolha a coluna.");
});

it("cancelamento sem os valores diz o que falta em cada um", async () => {
    const { usuario } = await abrir("/regras/cancelamento/30");
    await usuario.clear(texto("Nota cancelada, fiscal"));
    await usuario.clear(texto("Nota válida, fiscal"));
    await usuario.click(salvar());
    expect(texto("Nota cancelada, fiscal")).toHaveFocus();
    expect(texto("Nota cancelada, fiscal")).toHaveAccessibleDescription("Diga o que está escrito na nota cancelada.");
    expect(texto("Nota válida, fiscal")).toHaveAccessibleDescription("Diga o que está escrito na nota válida.");
});

it("se o app recusa ou não responde, a tela diz e nada do que foi digitado se perde", async () => {
    let falhar = true;
    servidor.antes = ({ metodo }) => {
        if (falhar && metodo === "put") throw recusa(500, "banco ocupado");
    };
    const { usuario } = await abrir("/regras/estorno/20");
    await escrever(usuario, "Nome", "O meu nome");
    await usuario.click(salvar());
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível salvar: banco ocupado");
    expect(texto("Nome")).toHaveValue("O meu nome");
    expect(situacao()).toBe("Mudanças não salvas");
    expect(salvar()).toHaveFocus();
    falhar = false;
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("dois cliques seguidos em Salvar mandam um pedido só", async () => {
    let soltar = () => {};
    servidor.antes = ({ metodo }) => metodo === "put" && new Promise<void>((ok) => (soltar = ok));
    const { usuario } = await abrir("/regras/estorno/20");
    await usuario.type(texto("Nome"), " 2");
    await usuario.dblClick(salvar());
    await waitFor(() => expect(enviados("put")).toHaveLength(1));
    expect(situacao()).toBe("Salvando");
    // O que se digita enquanto ela salva continua lá, e ainda falta salvar.
    await usuario.type(texto("Nome"), "3");
    await act(async () => soltar());
    await waitFor(() => expect(situacao()).toBe("Mudanças não salvas"));
    expect(texto("Nome")).toHaveValue("Estorno por documento 23");
    expect(enviados("put")).toHaveLength(1);
});
