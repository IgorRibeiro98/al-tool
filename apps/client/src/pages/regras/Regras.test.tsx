import { QueryObserver } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import api from "@/services/api";
import {
    type Pedido,
    type Usuario,
    abrir,
    ANTIGO,
    base,
    campo,
    CANCELAMENTO,
    colunas,
    dialogo,
    DO_RAZAO,
    endereco,
    enviados,
    escolher,
    escrever,
    ESTORNO,
    grupo,
    lista,
    montar,
    mudarNoServidor,
    naLista,
    nomesEm,
    opcoesDe,
    prepararServidor,
    recusa,
    salvar,
    segurar,
    semDialogo,
    servidor,
    situacao,
    texto,
    titulo,
    voltarParaAJanela,
} from "./apoio.test.util";

vi.mock("@/services/api", () => ({ API_BASE_URL: "/api", default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
beforeEach(prepararServidor);
afterEach(() => vi.restoreAllMocks());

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
        ["Criar regra de conciliação", "/regras/conciliacao/nova"],
        ["Criar regra de estorno", "/regras/estorno/nova"],
        ["Criar regra de cancelamento", "/regras/cancelamento/nova"],
        ["Criar mapeamento", "/regras/mapeamento/nova"],
        ["Criar chave", "/regras/chaves/nova"],
        ["Criar subtipo", "/regras/subtipos/nova"],
    ]);
});

it("cada regra da lista abre no endereço dela", async () => {
    await abrir("/regras/estorno/20");
    expect(naLista("Razão 223 x Livro")).toHaveAttribute("href", "/regras/conciliacao/10");
    expect(naLista("Entradas para Razão")).toHaveAttribute("href", "/regras/mapeamento/40");
    expect(naLista("Nota e valor")).toHaveAttribute("href", "/regras/chaves/50");
    expect(document.querySelector('a[href^="/configs"]')).toBeNull();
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
    servidor.listas["/keys"] = [];
    await abrir("/regras/estorno/20");
    expect(within(grupo("Cancelamento")).getByText("Nenhuma regra de cancelamento.")).toBeInTheDocument();
    expect(within(grupo("Chaves")).getByText("Nenhuma chave.")).toBeInTheDocument();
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
    ["/configs/conciliacao/10", "/regras/conciliacao/10"],
    ["/configs/conciliacao/new", "/regras/conciliacao/nova"],
    ["/configs/conciliacao", "/regras/conciliacao/10"],
    ["/configs/mapeamento/40", "/regras/mapeamento/40"],
    ["/configs/mapeamento/new", "/regras/mapeamento/nova"],
    ["/configs/mapeamento", "/regras/mapeamento/40"],
    ["/configs/keys", "/regras/chaves/50"],
    ["/configs/key-pairs", "/regras/chaves/50"],
    ["/regras", "/regras/conciliacao/10"],
])("%s leva a %s", async (antigo, novo) => {
    await abrir(antigo);
    expect(endereco()).toBe(novo);
});

it("Regras abre a primeira que existir, no primeiro grupo que tiver alguma", async () => {
    for (const vazia of ["conciliacao", "estorno", "cancelamento", "mapeamento"]) servidor.listas[`/configs/${vazia}`] = [];
    await abrir("/regras");
    expect(endereco()).toBe("/regras/chaves/50");
});

it("Regras espera o grupo de cima antes de escolher a primeira", async () => {
    const soltar = segurar(({ url }) => url === "/configs/conciliacao");
    montar("/regras");
    expect(await screen.findByRole("link", { name: "Estorno por documento" })).toBeInTheDocument();
    expect(endereco()).toBe("/regras");
    await soltar();
    await waitFor(() => expect(endereco()).toBe("/regras/conciliacao/10"));
});

it("sem nenhuma regra, Regras convida a criar a primeira", async () => {
    for (const caminho of Object.keys(servidor.listas)) servidor.listas[caminho] = [];
    const { usuario } = montar("/regras");
    expect(await screen.findByRole("heading", { level: 1, name: "Ainda não há regra de conciliação" })).toBeInTheDocument();
    await usuario.click(within(screen.getByRole("region", { name: "Regra aberta" })).getByRole("link", { name: "Criar regra de conciliação" }));
    expect(endereco()).toBe("/regras/conciliacao/nova");
});

it("se nenhuma lista carrega, Regras diz isso em vez de convidar", async () => {
    let falhar = true;
    servidor.antes = ({ url }) => {
        if (falhar && url !== "/license/status") throw recusa(500, "banco ocupado");
    };
    const { usuario } = montar("/regras");
    const aberta = await screen.findByRole("region", { name: "Regra aberta" });
    expect(await within(aberta).findByRole("alert")).toHaveTextContent("banco ocupado");
    falhar = false;
    await usuario.click(within(aberta).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(endereco()).toBe("/regras/conciliacao/10"));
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
    const voltar = await screen.findByRole("button", { name: "Voltar para a nova conciliação" }, { timeout: 5_000 });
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

    expect(await screen.findByRole("textbox", { name: "Nome" }, { timeout: 5_000 })).toHaveValue("Fechamento de novembro");
    expect(endereco()).toContain("/conciliacoes/new?a=2&b=6");
    expect(screen.getByRole("combobox", { name: "Regra de estorno" })).toHaveTextContent("Por documento");
}, 20_000);

it("quem vem de uma conciliação que não rodou volta para a lista, mesmo depois de outras regras", async () => {
    const rodada = { id: 5, nome: "Fornecedores 11/2025", status: "FAILED", erro: "Falta a coluna Valor.", etapas: ["conciliacao"], config_conciliacao_id: 10, bases: { a: [], b: [] } };
    servidor.listas["/conciliacoes"] = [rodada];
    const { usuario } = montar("/");
    await usuario.click(await screen.findByRole("link", { name: "Corrigir as regras" }, { timeout: 5_000 }));
    expect(endereco()).toBe("/regras/conciliacao/10");
    const voltar = await screen.findByRole("button", { name: "Voltar para Conciliações" });
    expect(screen.getByText("A conciliação que não rodou continua na lista.")).toBeInTheDocument();
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    await usuario.click(naLista("Notas canceladas"));
    await usuario.click(voltar);
    expect(endereco()).toBe("/");
});

it("a tela da conciliação que não rodou também leva a corrigir as regras, e o caminho de volta é para ela", async () => {
    const rodada = { id: 5, nome: "Fornecedores 11/2025", status: "FAILED", erro: "Falta a coluna Valor.", etapas: ["conciliacao"], config_conciliacao_id: 10, bases: { a: [], b: [] } };
    const atender = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((url, ...resto) => (url === "/conciliacoes/5" ? (Promise.resolve({ data: { job: rodada, metrics: null } }) as never) : atender(url, ...resto)));
    const { usuario } = montar("/conciliacoes/5");
    await usuario.click(await screen.findByRole("link", { name: "Corrigir as regras" }, { timeout: 5_000 }));
    expect(endereco()).toBe("/regras/conciliacao/10");
    expect(await screen.findByText("A conciliação ainda não rodou.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Voltar para a conciliação" }));
    expect(endereco()).toBe("/conciliacoes/5");
});

it("Nova atribuição leva a criar a chave que falta, e o caminho de volta é para ela", async () => {
    servidor.listas["/keys-pairs"] = [];
    const { usuario } = montar("/atribuicoes/new");
    await usuario.click(await screen.findByRole("link", { name: "Criar chave" }, { timeout: 5_000 }));
    expect(endereco()).toBe("/regras/chaves/nova");
    expect(await screen.findByText("A nova atribuição ficou como você deixou.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Voltar para a nova atribuição" }));
    expect(endereco()).toBe("/atribuicoes/new");
});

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

const TOTAL: OutroNome = { id: 7, lado: "a", coluna: "valor", titulo: "Total", vistoEm: "Razão, 02/2030", tambemEm: ["Chave Nota"] };
const TAMBEM_TOTAL = "Também aceita Total, como em Razão, 02/2030. Vale também em Chave Nota.";
const REMOVER_TOTAL = "Remover Total de Valor";
const comNomes = (id: number, ...outrosNomes: OutroNome[]) => mudarNoServidor("/configs/estorno", id, { outrosNomes });
const removerTotal = () => screen.getByRole("button", { name: REMOVER_TOTAL });
const remocoes = () => servidor.pedidos.filter((p) => p.url === "/nomes-de-coluna/7");

it("a regra mostra os outros nomes da coluna, e Remover vale na hora", async () => {
    comNomes(20, TOTAL);
    const { usuario, cache } = await abrir("/regras/estorno/20");
    const dito = screen.getByText(TAMBEM_TOTAL);
    expect(campo(VALOR)).toHaveAccessibleDescription(expect.stringContaining(TAMBEM_TOTAL));
    expect(campo(NUMERO)).not.toHaveAccessibleDescription();
    await escrever(usuario, "Nome", "Digitado e não salvo");
    cache.setQueryData(["nomesDeColuna", "de antes"], { bases: [], impedimentos: [] });
    servidor.pedidos.length = 0;

    await usuario.click(removerTotal());
    await waitFor(() => expect(dito).not.toBeInTheDocument());
    expect(servidor.pedidos).toContainEqual({ metodo: "delete", url: "/nomes-de-coluna/7" });
    semDialogo();
    expect(campo(VALOR)).toHaveFocus();
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(texto("Nome")).toHaveValue("Digitado e não salvo");
    expect(situacao()).toBe("Mudanças não salvas");
    expect(screen.queryByText(/mudada em outra janela/)).not.toBeInTheDocument();
    // O nome pode estar em qualquer lista, e Nova conciliação tem de perguntar de novo.
    const lidas = servidor.pedidos.filter((p) => p.metodo === "get").map((p) => p.url);
    expect(lidas).toEqual(expect.arrayContaining(["/configs/conciliacao", "/configs/estorno", "/configs/cancelamento", "/configs/mapeamento", "/keys-pairs", "/keys", "/bases/subtypes"]));
    expect(cache.getQueryData(["nomesDeColuna", "de antes"])).toBeUndefined();
});

it("o nome que está em mais de uma regra sai de todas", async () => {
    comNomes(20, { ...TOTAL, tambemEm: ["Estorno antigo"] });
    comNomes(21, { ...TOTAL, id: 8, tambemEm: ["Estorno por documento"] });
    const { usuario, cache } = await abrir("/regras/estorno/21");
    expect(screen.getByText(/Vale também em Estorno por documento\./)).toBeInTheDocument();
    await usuario.click(naLista("Estorno por documento"));
    await usuario.click(await screen.findByRole("button", { name: REMOVER_TOTAL }));
    await waitFor(() => expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument());
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    await usuario.click(naLista(/^Estorno antigo/));
    await waitFor(() => expect(titulo()).toBe("Estorno antigo"));
    expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument();
});

it("se não deu para remover, diz isso, a linha fica, e dá para tentar de novo", async () => {
    comNomes(20, TOTAL);
    const { usuario, cache } = await abrir("/regras/estorno/20");
    cache.setQueryData(["nomesDeColuna", "de antes"], { bases: [], impedimentos: [] });
    servidor.antes = (pedido) => {
        if (pedido.metodo === "delete") throw recusa(503, "Banco ocupado");
    };
    await usuario.click(removerTotal());
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível remover: Banco ocupado");
    expect(screen.getByText(TAMBEM_TOTAL)).toBeInTheDocument();
    expect(removerTotal()).toHaveFocus();
    expect(cache.getQueryData(["nomesDeColuna", "de antes"])).toBeDefined();

    servidor.antes = () => undefined;
    await usuario.click(removerTotal());
    await waitFor(() => expect(screen.queryByText(TAMBEM_TOTAL)).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("Remover não vai duas vezes, e quem já foi para outro campo fica nele", async () => {
    comNomes(20, TOTAL);
    const { usuario } = await abrir("/regras/estorno/20");
    const soltar = segurar((p) => p.metodo === "delete");
    await usuario.dblClick(removerTotal());
    await usuario.click(removerTotal());
    expect(remocoes()).toHaveLength(1);
    expect(removerTotal()).toHaveAttribute("aria-disabled", "true");
    expect(removerTotal()).toHaveFocus();
    await usuario.click(texto("Nome"));
    await soltar();
    await waitFor(() => expect(screen.queryByText(TAMBEM_TOTAL)).not.toBeInTheDocument());
    expect(texto("Nome")).toHaveFocus();
    expect(remocoes()).toHaveLength(1);
});

it("quem sai da regra e volta com a remoção a caminho não manda outra, e a linha sai quando ela termina", async () => {
    comNomes(20, TOTAL);
    const { usuario } = await abrir("/regras/estorno/20");
    const soltar = segurar((p) => p.metodo === "delete");
    await usuario.click(removerTotal());
    await usuario.click(naLista(/^Estorno antigo/));
    await waitFor(() => expect(titulo()).toBe("Estorno antigo"));
    await usuario.click(naLista("Estorno por documento"));
    const deVolta = await screen.findByRole("button", { name: REMOVER_TOTAL });
    expect(deVolta).toHaveAttribute("aria-disabled", "true");
    await usuario.click(deVolta);
    expect(remocoes()).toHaveLength(1);
    // A lista nova demora: o que já saiu não volta à tela enquanto isso.
    const lista = segurar((p) => p.url === "/configs/estorno");
    await soltar();
    await waitFor(() => expect(screen.queryByText(TAMBEM_TOTAL)).not.toBeInTheDocument());
    expect(campo(VALOR)).toHaveFocus();
    await usuario.click(naLista(/^Estorno antigo/));
    await waitFor(() => expect(titulo()).toBe("Estorno antigo"));
    await usuario.click(naLista("Estorno por documento"));
    await screen.findByRole("combobox", { name: VALOR });
    expect(screen.queryByText(TAMBEM_TOTAL)).not.toBeInTheDocument();
    await lista();
});

it("a falha de antes não aparece de novo para quem volta à regra", async () => {
    comNomes(20, TOTAL);
    const { usuario } = await abrir("/regras/estorno/20");
    servidor.antes = (pedido) => {
        if (pedido.metodo === "delete") throw recusa(503, "Banco ocupado");
    };
    await usuario.click(removerTotal());
    await screen.findByRole("alert");
    await usuario.click(naLista(/^Estorno antigo/));
    await waitFor(() => expect(titulo()).toBe("Estorno antigo"));
    await usuario.click(naLista("Estorno por documento"));
    expect(await screen.findByRole("button", { name: REMOVER_TOTAL })).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await usuario.click(removerTotal());
    expect(await screen.findByRole("alert")).toHaveTextContent("Banco ocupado");
});

it("Remover refaz também a conferência que está na tela", async () => {
    comNomes(20, TOTAL);
    const { usuario, cache } = await abrir("/regras/estorno/20");
    const conferir = vi.fn(async () => ({ bases: [], impedimentos: [] }));
    const parar = new QueryObserver(cache, { queryKey: ["nomesDeColuna", "na tela"], queryFn: conferir }).subscribe(() => {});
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(conferir).toHaveBeenCalledTimes(1);
    await usuario.click(removerTotal());
    await waitFor(() => expect(conferir).toHaveBeenCalledTimes(2));
    parar();
});

it("com a base excluída, o foco vai ao Remover seguinte e, sem outro, à Base da regra", async () => {
    servidor.bases = servidor.bases.filter((b) => b.id !== 2);
    comNomes(20, TOTAL, { ...TOTAL, id: 8, titulo: "Montante" });
    const { usuario } = await abrir("/regras/estorno/20");
    expect(campo(VALOR)).toBeDisabled();
    await usuario.click(removerTotal());
    await waitFor(() => expect(screen.getAllByText(/^Também aceita/)).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Remover Montante de Valor" })).toHaveFocus();
    await usuario.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument());
    expect(campo(BASE)).toHaveFocus();
});

it("a resposta de Remover se perde: tentar de novo acha que ele já saiu, e a linha sai", async () => {
    comNomes(20, TOTAL);
    const { usuario } = await abrir("/regras/estorno/20");
    servidor.depois = (pedido) => {
        if (pedido.metodo === "delete") throw new Error("Network Error");
    };
    await usuario.click(removerTotal());
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível remover. O app não respondeu.");
    await usuario.click(removerTotal());
    await waitFor(() => expect(screen.queryByText(TAMBEM_TOTAL)).not.toBeInTheDocument());
    expect(campo(VALOR)).toHaveFocus();
});

it("nome sem título, sem a base em que foi visto, e o da coluna que saiu do campo", async () => {
    comNomes(
        20,
        { ...TOTAL, titulo: "", tambemEm: ["Chave Nota", "Notas canceladas"] },
        { ...TOTAL, id: 8, vistoEm: null, tambemEm: [] },
        { ...TOTAL, id: 9, lado: "b", titulo: "Do outro lado" },
    );
    const { usuario } = await abrir("/regras/estorno/20");
    const ditos = () => screen.queryAllByText(/^Também aceita/).map((d) => d.textContent);
    expect(ditos()).toEqual(["Também aceita uma coluna sem título, como em Razão, 02/2030. Vale também em Chave Nota e Notas canceladas.", "Também aceita Total."]);
    expect(screen.getByRole("button", { name: "Remover a coluna sem título de Valor" })).toBeInTheDocument();
    await escolher(usuario, VALOR, "Documento");
    expect(ditos()).toEqual([]);
});

it("cancelamento também mostra os outros nomes da coluna que indica", async () => {
    mudarNoServidor("/configs/cancelamento", 30, { outrosNomes: [{ ...TOTAL, lado: "b", coluna: "situacao", titulo: "Status", vistoEm: "Livro, 02/2030", tambemEm: [] }] });
    const { usuario } = await abrir("/regras/cancelamento/30");
    expect(screen.getByText("Também aceita Status, como em Livro, 02/2030.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Remover Status de Situação" }));
    await waitFor(() => expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument());
    expect(campo("Coluna que indica, fiscal")).toHaveFocus();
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
}, 20_000);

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

/** Três telas no histórico do navegador, com a regra no meio. */
async function noMeioDoHistorico() {
    window.history.replaceState({ idx: 0 }, "", "/bases");
    window.history.pushState({ idx: 1 }, "", "/regras/estorno/20");
    window.history.pushState({ idx: 2 }, "", "/regras/cancelamento/30");
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/regras/estorno/20"));
    return abrir("/regras/estorno/20", "do navegador");
}
const andar = (passos: number) => act(async () => window.history.go(passos));
const responderSair = async (usuario: Usuario, resposta: "Descartar" | "Continuar editando") => {
    await usuario.click(within(dialogo()).getByRole("button", { name: resposta }));
    await waitFor(semDialogo);
};

it.each([
    ["voltar", -1, "/bases"],
    ["avançar", 1, "/regras/cancelamento/30"],
])("%s pelo navegador com mudança não salva pergunta, e ficar deixa tudo como estava", async (_, passos, destino) => {
    const { usuario } = await noMeioDoHistorico();
    await usuario.type(texto("Nome"), " 2");
    for (let vez = 0; vez < 2; vez++) {
        await andar(passos);
        expect(await screen.findByRole("alertdialog", { name: "Sair sem salvar?" })).toBeInTheDocument();
        await waitFor(() => expect(window.history.state.idx).toBe(1));
        expect(window.location.pathname).toBe("/regras/estorno/20");
        await responderSair(usuario, "Continuar editando");
        expect(endereco()).toBe("/regras/estorno/20");
        expect(texto("Nome")).toHaveValue("Estorno por documento 2");
    }

    await andar(passos);
    await screen.findByRole("alertdialog");
    await responderSair(usuario, "Descartar");
    await waitFor(() => expect(endereco()).toBe(destino));
    expect(window.history.state.idx).toBe(1 + passos);
    expect(enviados("put")).toHaveLength(0);

    // Uma resposta vale para uma saída.
    await andar(-passos);
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/20"));
    await usuario.type(await screen.findByRole("textbox", { name: "Nome" }), "x");
    await andar(passos);
    await screen.findByRole("alertdialog", { name: "Sair sem salvar?" });
    await responderSair(usuario, "Descartar");
    await waitFor(() => expect(endereco()).toBe(destino));
});

it("voltar pelo navegador sem mudança, ou depois de salvar, não pergunta", async () => {
    const { usuario } = await noMeioDoHistorico();
    await andar(1);
    await waitFor(() => expect(endereco()).toBe("/regras/cancelamento/30"));
    semDialogo();
    await andar(-1);
    await waitFor(() => expect(endereco()).toBe("/regras/estorno/20"));
    await usuario.type(await screen.findByRole("textbox", { name: "Nome" }), " 2");
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    await andar(-1);
    await waitFor(() => expect(endereco()).toBe("/bases"));
    semDialogo();
});

it.each([
    ["regra gravada", "/regras/estorno/20", "put"],
    ["subtipo novo", "/regras/subtipos/nova", "post"],
])("%s: voltar enquanto salva espera o resultado, e segue quando salvou", async (_, de, metodo) => {
    const { usuario } = await abrir(de);
    const soltar = segurar((p) => p.metodo === metodo);
    await usuario.type(texto("Nome"), " 2");
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Salvando"));
    fireEvent.click(screen.getByText("Voltar do navegador"));
    expect(await screen.findByRole("alertdialog", { name: "Sair sem salvar?" })).toBeInTheDocument();
    expect(endereco()).toBe(de);
    await soltar();
    await waitFor(() => expect(endereco()).toBe("/bases"));
    await waitFor(semDialogo);
    expect(enviados(metodo as Pedido["metodo"])).toHaveLength(1);
});

it("o botão que volta para a outra tela pergunta uma vez só", async () => {
    servidor.listas["/configs/estorno"] = [];
    const { usuario } = montar("/conciliacoes/new?a=2&b=6");
    await usuario.click(await screen.findByRole("link", { name: "Criar regra de estorno" }, { timeout: 5_000 }));
    await usuario.type(await screen.findByRole("textbox", { name: "Nome" }, { timeout: 5_000 }), "x");
    await usuario.click(screen.getByRole("button", { name: "Voltar para a nova conciliação" }));
    await responderSair(usuario, "Descartar");
    await waitFor(() => expect(endereco()).toContain("/conciliacoes/new"));
    semDialogo();
}, 20_000);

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
    expect(chaves).toEqual(expect.arrayContaining(["baseSubtypes", "bases", "chaves", "keysPairs"]));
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

it.each(["Descartar", "Continuar editando"])("sair durante a leitura que vem antes de gravar, e %s: só grava quem ficou", async (resposta) => {
    const { usuario, cache } = await abrir("/regras/estorno/20");
    const soltar = segurar((p) => p.metodo === "get" && p.url === "/configs/estorno/20");
    await usuario.type(texto("Nome"), " 2");
    await usuario.click(salvar());
    await usuario.click(naLista(/Estorno antigo/));
    await usuario.click(within(dialogo()).getByRole("button", { name: resposta }));
    await waitFor(semDialogo);
    await soltar();
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    await act(() => new Promise<void>((ok) => setTimeout(ok, 50)));
    expect(enviados("put")).toHaveLength(resposta === "Descartar" ? 0 : 1);
});

it("o que se apaga durante a leitura que vem antes de gravar não vai vazio", async () => {
    const { usuario } = await abrir("/regras/estorno/20");
    const soltar = segurar((p) => p.metodo === "get" && p.url === "/configs/estorno/20");
    await usuario.type(texto("Nome"), " 2");
    await usuario.click(salvar());
    await usuario.clear(texto("Nome"));
    await soltar();
    await waitFor(() => expect(texto("Nome")).toHaveAccessibleDescription("Dê um nome à regra."));
    expect(enviados("put")).toHaveLength(0);
});
