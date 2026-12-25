import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "next-themes";
import { createBrowserRouter, createMemoryRouter, RouterProvider, useLocation, useNavigate } from "react-router-dom";
import { expect, vi } from "vitest";
import { Rotas } from "@/App";
import { novoQueryClient } from "@/lib/queryClient";
import api from "@/services/api";

/*
 * O que os testes da área Regras têm em comum. Quem usa troca a API pela de mentira:
 * vi.mock("@/services/api", () => ({ API_BASE_URL: "/api", default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
 */

// ---------------------------------------------------------------- o backend de mentira

export type Registro = { id: number } & Record<string, unknown>;
export const base = (id: number, tipo: BaseType, nome: string, periodo: string | null, campos: Partial<Base> = {}): Base => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return { id, tipo, nome, periodo, periodoChave: ano ? `${ano}-${mes}` : null, tabela_sqlite: `base_${id}`, rowCount: 10, ...campos };
};
export const colunas = (nomes: Record<string, string>): BaseColumn[] =>
    Object.entries(nomes).map(([sqlite_name, excel_name], i) => ({ id: i + 1, col_index: i, letra: String.fromCharCode(65 + i), excel_name, sqlite_name }) as BaseColumn);

export const DO_RAZAO = { documento: "Documento", estorno_c: "Estorno c/", valor: "Valor" };
export const ESTORNO = { id: 20, nome: "Estorno por documento", base_id: 2, coluna_a: "estorno_c", coluna_b: "documento", coluna_soma: "valor", limite_zero: 0.05, ativa: 1, usos: 3 };
export const ANTIGO = { ...ESTORNO, id: 21, nome: "Estorno antigo", ativa: 0, usos: 1 };
export const CANCELAMENTO = { id: 30, nome: "Notas canceladas", base_id: 4, coluna_indicador: "situacao", valor_cancelado: "Cancelada", valor_nao_cancelado: "Normal", ativa: 1, usos: 0 };

export type Pedido = { metodo: "get" | "post" | "put" | "delete"; url: string; corpo?: unknown };
export let servidor: {
    bases: Base[];
    colunas: Record<number, BaseColumn[]>;
    /** Pelo endereço da lista. */
    listas: Record<string, Registro[]>;
    pedidos: Pedido[];
    /** Antes de responder: pode demorar ou recusar. */
    antes: (pedido: Pedido) => unknown;
    /** Depois de gravar: a resposta pode se perder. */
    depois: (pedido: Pedido) => unknown;
};
export const recusa = (status: number, error?: string) => Object.assign(new Error("recusado"), { response: { status, data: { error } } });
export const COM_ENVELOPE = ["/bases/subtypes", "/keys-pairs", "/keys", "/conciliacoes"];

/** Um par sai com a chave de cada lado, como ela está agora. A que o teste pôs dentro dele vale se não há outra. */
const comOsLados = (par: Registro): Registro => {
    const lado = (campo: string) => servidor.listas["/keys"].find((k) => k.id === par[`${campo}_id`]) ?? par[campo] ?? null;
    return { ...par, contabil_key: lado("contabil_key"), fiscal_key: lado("fiscal_key") };
};
const ladosDe = (par?: Registro) => [par?.contabil_key_id, par?.fiscal_key_id];
/** Com o par vão as chaves de lado que nenhum outro usa. */
const apagarLados = (par: Registro | undefined) => {
    const usadas = servidor.listas["/keys-pairs"].flatMap(ladosDe);
    servidor.listas["/keys"] = servidor.listas["/keys"].filter((k) => !ladosDe(par).includes(k.id) || usadas.includes(k.id));
};

/** Como o de verdade: o nome sai de todas as que o têm para a mesma coluna. */
const esquecer = (id: number) => {
    const daquela = (r: Registro) => (r.outrosNomes as OutroNome[] | undefined) ?? [];
    const nome = Object.values(servidor.listas).flat().flatMap(daquela).find((n) => n.id === id);
    if (!nome) throw recusa(404, "Esse nome já não existe.");
    const outro = (n: OutroNome) => n.lado !== nome.lado || n.coluna !== nome.coluna || n.titulo !== nome.titulo;
    for (const [caminho, regras] of Object.entries(servidor.listas)) {
        servidor.listas[caminho] = regras.map((r) => (r.outrosNomes ? { ...r, outrosNomes: daquela(r).filter(outro) } : r));
    }
    return { data: "" };
};

export async function atender(pedido: Pedido): Promise<{ data: unknown }> {
    const { metodo, url, corpo } = pedido;
    servidor.pedidos.push(pedido);
    await servidor.antes(pedido);
    if (url === "/license/status") return { data: { status: "active", expiresAt: null } };
    if (url === "/bases") return { data: { data: servidor.bases, total: servidor.bases.length } };
    const deColunas = /^\/bases\/(\d+)\/columns$/.exec(url);
    if (deColunas) return { data: { data: servidor.colunas[Number(deColunas[1])] ?? [] } };
    if (url === "/conciliacoes/regras-que-servem") return { data: { conciliacao: [], estorno: [], cancelamento: [] } };
    const doNome = /^\/nomes-de-coluna\/(\d+)$/.exec(url);
    if (doNome) return esquecer(Number(doNome[1]));
    const caminho = Object.keys(servidor.listas).find((c) => url === c || url.startsWith(`${c}/`));
    if (!caminho) return { data: { data: [], total: 0, totalPages: 0 } };

    const lista = servidor.listas[caminho];
    const sair = (r: Registro) => (caminho === "/keys-pairs" ? comOsLados(r) : r);
    const responder = (dados: Registro | Registro[]) => {
        const saida = Array.isArray(dados) ? dados.map(sair) : sair(dados);
        return { data: COM_ENVELOPE.includes(caminho) ? { data: saida } : saida };
    };
    if (url === caminho && metodo === "get") return responder(lista);
    if (metodo === "post") {
        const criada = caminho === "/keys" && { created_at: new Date().toISOString().slice(0, 19).replace("T", " ") };
        const novo = { id: 100 + lista.length, ...criada, ...(corpo as object) };
        servidor.listas[caminho] = [novo, ...lista];
        return responder(novo);
    }
    const id = Number(url.slice(caminho.length + 1));
    const achado = lista.find((r) => r.id === id);
    if (metodo === "delete") {
        const par = caminho === "/keys" && servidor.listas["/keys-pairs"].find((p) => ladosDe(p).includes(id));
        if (par) throw recusa(409, `Não dá para excluir: em uso por par "${par.nome}".`);
        servidor.listas[caminho] = lista.filter((r) => r.id !== id);
        if (caminho === "/keys-pairs") apagarLados(achado);
        return { data: "" };
    }
    if (!achado) throw recusa(404, "Not found");
    if (metodo === "get") return responder(achado);
    // Como o de verdade: quantas conciliações a usam só vem na lista.
    const { usos: _, ...mudado } = { usos: 0, ...achado, ...(corpo as object) };
    servidor.listas[caminho] = lista.map((r) => (r.id === id ? { ...r, ...mudado } : r));
    return responder(mudado as Registro);
}
export const enviados = (metodo: Pedido["metodo"]) => servidor.pedidos.filter((p) => p.metodo === metodo && p.url !== "/maintenance/cleanup");
export const mudarNoServidor = (caminho: string, id: number, campos: object) => {
    servidor.listas[caminho] = servidor.listas[caminho].map((r) => (r.id === id ? { ...r, ...campos } : r));
};

/** O servidor só atende estes pedidos quando o teste manda. */
export function segurar(quais: (pedido: Pedido) => boolean) {
    let soltar!: () => void;
    const espera = new Promise<void>((ok) => {
        soltar = ok;
    });
    servidor.antes = (pedido) => (quais(pedido) ? espera : undefined);
    return () => act(async () => soltar());
}

/** Vai no `beforeEach` de cada arquivo. */
export function prepararServidor() {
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
            "/keys-pairs": [{ id: 50, nome: "Nota e valor", contabil_key_id: 500, fiscal_key_id: 501, usos: [] }],
            "/keys": [
                { id: 501, nome: "Nota e valor", base_tipo: "FISCAL", base_subtipo: null, columns: ["nota", "valor_contabil"] },
                { id: 500, nome: "Nota e valor", base_tipo: "CONTABIL", base_subtipo: null, columns: ["nota", "valor"] },
            ],
            "/bases/subtypes": [
                { id: 60, name: "Razão", bases: 3, chaves: 2 },
                { id: 61, name: "Entradas", bases: 1, chaves: 0 },
                { id: 62, name: "Sem uso", bases: 0, chaves: 0 },
            ],
        },
        pedidos: [],
        antes: () => undefined,
        depois: () => undefined,
    };
    const pedir = async (pedido: Pedido) => {
        const resposta = await atender(pedido);
        await servidor.depois(pedido);
        return resposta;
    };
    vi.mocked(api.get).mockImplementation((url) => pedir({ metodo: "get", url }) as never);
    vi.mocked(api.post).mockImplementation((url, corpo) => pedir({ metodo: "post", url, corpo }) as never);
    vi.mocked(api.put).mockImplementation((url, corpo) => pedir({ metodo: "put", url, corpo }) as never);
    vi.mocked(api.delete).mockImplementation((url) => pedir({ metodo: "delete", url }) as never);
}

// ---------------------------------------------------------------- a tela

export function Endereco() {
    const { pathname, search } = useLocation();
    const navegar = useNavigate();
    return (
        <>
            <p data-testid="endereco">{pathname + search}</p>
            <button onClick={() => navegar(-1)}>Voltar do navegador</button>
        </>
    );
}
export const endereco = () => screen.getByTestId("endereco").textContent;

/** O histórico é o do navegador, como no app, ou, sem dizer nada, um só do teste. */
export function montar(rota: string, historico: "do navegador" | "do teste" = "do teste") {
    const rotas = [
        {
            path: "*",
            element: (
                <>
                    <Endereco />
                    <Rotas />
                </>
            ),
        },
    ];
    const roteador = historico === "do teste" ? createMemoryRouter(rotas, { initialEntries: ["/bases", rota] }) : createBrowserRouter(rotas);
    const cache = novoQueryClient();
    const tela = render(
        <ThemeProvider attribute="class">
            <QueryClientProvider client={cache}>
                <RouterProvider router={roteador} />
            </QueryClientProvider>
        </ThemeProvider>,
    );
    return { usuario: userEvent.setup(), cache, sair: tela.unmount };
}
/** Espera também as bases e as colunas da regra. */
export async function abrir(rota: string, historico?: Parameters<typeof montar>[1]) {
    const tela = montar(rota, historico);
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    await waitFor(() => expect(tela.cache.isFetching()).toBe(0));
    return tela;
}
export const voltarParaAJanela = async (cache: ReturnType<typeof novoQueryClient>) => {
    await act(async () => {
        window.dispatchEvent(new Event("visibilitychange"));
        await Promise.resolve();
    });
    await waitFor(() => expect(cache.isFetching()).toBe(0));
};

export const lista = () => screen.getByRole("navigation", { name: "Regras" });
export const grupo = (nome: string) => within(lista()).getByRole("region", { name: nome });
export const nomesEm = (nome: string) => within(within(grupo(nome)).getByRole("list")).getAllByRole("link").map((a) => a.textContent);
export const naLista = (nome: string | RegExp) => within(lista()).getByRole("link", { name: nome });
export const titulo = () => screen.getByRole("heading", { level: 1 }).textContent;
export const campo = (nome: string) => screen.getByRole("combobox", { name: nome });
export const texto = (nome: string) => screen.getByRole("textbox", { name: nome });
export const salvar = () => screen.getByRole("button", { name: "Salvar" });
export const situacao = () => within(salvar().closest("header")!).getByRole("status").textContent;
export const dialogo = () => screen.getByRole("alertdialog");
export const semDialogo = () => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

export type Usuario = ReturnType<typeof userEvent.setup>;
export const opcoesDe = async (usuario: Usuario, nome: string) => {
    await usuario.click(campo(nome));
    const textos = (await screen.findAllByRole("option")).map((o) => o.textContent);
    await usuario.keyboard("{Escape}");
    return textos;
};
export const escolher = async (usuario: Usuario, nome: string, opcao: string) => {
    await usuario.click(campo(nome));
    await usuario.click(await screen.findByRole("option", { name: opcao }));
};
export const escrever = async (usuario: Usuario, nome: string, novo: string) => {
    await usuario.clear(texto(nome));
    if (novo) await usuario.type(texto(nome), novo);
};
