import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
    abrir,
    campo,
    colunas,
    dialogo,
    endereco,
    escolher,
    escrever,
    grupo,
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
    type Usuario,
} from "./apoio.test.util";

// São formulários inteiros, com muitas escolhas: com a máquina ocupada, passam dos 5 s de costume.
vi.setConfig({ testTimeout: 20_000 });
vi.mock("@/services/api", () => ({ API_BASE_URL: "/api", default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

// ---------------------------------------------------------------- os dados

const lado = (id: number, base_tipo: BaseType, nome: string, columns: string[], base_subtipo: string | null = null) => ({
    id,
    nome,
    descricao: null,
    base_tipo,
    base_subtipo,
    columns,
});
const par = (id: number, nome: string, contabil_key_id: number, fiscal_key_id: number, usos: unknown[] = []) => ({
    id,
    nome,
    descricao: null,
    contabil_key_id,
    fiscal_key_id,
    usos,
});
const USOS = [
    { tipo: "conciliacao", id: 10, nome: "Razão 223 x Livro" },
    { tipo: "conciliacao", id: 11, nome: "Razão 224 x Livro" },
    { tipo: "atribuicao", id: 7, nome: "CFOP de novembro" },
];
const DO_RAZAO = { nota: "Nota Fiscal", documento: "Documento", valor: "Valor" };
const DO_LIVRO = { nota: "Nota Fiscal", entrada: "Entrada", valor_contabil: "Valor Contábil" };

beforeEach(() => {
    prepararServidor();
    const subtipos: Record<number, string> = { 1: "Razão", 2: "Razão", 3: "Balancete", 4: "Entradas", 6: "Entradas" };
    servidor.bases = servidor.bases.map((b) => ({ ...b, subtype: subtipos[b.id] }));
    servidor.colunas = {
        1: colunas(DO_RAZAO),
        2: colunas(DO_RAZAO),
        3: colunas({ nota: "Nº da nota", montante: "Montante" }),
        4: colunas(DO_LIVRO),
        6: colunas(DO_LIVRO),
    };
    servidor.listas["/bases/subtypes"] = [
        { id: 60, name: "Razão", bases: 2, chaves: 0 },
        { id: 61, name: "Entradas", bases: 2, chaves: 0 },
        { id: 62, name: "Balancete", bases: 1, chaves: 0 },
        { id: 63, name: "Sem base", bases: 0, chaves: 0 },
    ];
    servidor.listas["/keys"] = [
        lado(12, "CONTABIL", "Documento", ["documento"], "Razão"),
        lado(511, "FISCAL", "Nota", ["nota"]),
        lado(510, "CONTABIL", "Nota", ["nota"]),
        lado(501, "FISCAL", "Nota e valor", ["nota", "valor_contabil"]),
        lado(500, "CONTABIL", "Nota e valor", ["nota", "valor"]),
    ];
    servidor.listas["/keys-pairs"] = [par(51, "Nota", 510, 511), par(50, "Nota e valor", 500, 501, USOS)];
});
afterEach(() => vi.restoreAllMocks());

const NOVA = "/regras/chaves/nova";
const EM_USO = "/regras/chaves/50";
const LIVRE = "/regras/chaves/51";
const AVULSA = "/regras/chaves/-12";

type NomeDoLado = "contábil" | "fiscal";
const botao = (nome: string | RegExp) => screen.getByRole("button", { name: nome });
const semBotao = (nome: string) => expect(screen.queryByRole("button", { name: nome })).not.toBeInTheDocument();
const aberta = () => screen.getByRole("region", { name: "Regra aberta" });
const fichas = (l: NomeDoLado) =>
    within(screen.getByRole("list", { name: `Colunas, ${l}` }))
        .getAllByRole("listitem")
        .map((li) => li.textContent);
const painel = (l: NomeDoLado) => screen.getByRole("group", { name: `Escolher colunas, ${l}` });
const caixa = (l: NomeDoLado, nome: string) => within(painel(l)).getByRole("checkbox", { name: nome });
const marcar = async (usuario: Usuario, l: NomeDoLado, ...nomes: string[]) => {
    for (const nome of nomes) await usuario.click(caixa(l, nome));
};
const mudarColunas = (usuario: Usuario, l: NomeDoLado) => usuario.click(botao(`Mudar colunas, ${l}`));
/** As escolhidas, com a lista aberta, na ordem das linhas. */
const escolhidas = (l: NomeDoLado) => screen.queryAllByText(new RegExp(`^\\d+ª coluna ${l}:$`)).map((e) => e.parentElement!.textContent!.replace(/^.*?: /, ""));
const anuncio = () => document.querySelector("p[role=status].sr-only")!.textContent;
const salvou = async (usuario: Usuario) => {
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
};
const pedidos = () => servidor.pedidos.filter((p) => p.metodo !== "get" && /^\/keys/.test(p.url)).map(({ metodo, url, corpo }) => [metodo, url, corpo].filter((x) => x !== undefined));

// ---------------------------------------------------------------- ver

it("a chave aberta é um T só: nome, descrição, para que serve e as colunas de cada lado, em ordem", async () => {
    mudarNoServidor("/keys-pairs", 50, { descricao: "A mais segura" });
    await abrir(EM_USO);
    expect(titulo()).toBe("Nota e valor");
    expect(texto("Nome")).toHaveValue("Nota e valor");
    expect(texto("Descrição")).toHaveValue("A mais segura");
    expect(texto("Descrição")).not.toBeRequired();
    expect(campo("Vale para, contábil")).toHaveTextContent("Todos os subtipos");
    expect(fichas("contábil")).toEqual(["Nota Fiscal", "Valor"]);
    expect(fichas("fiscal")).toEqual(["Nota Fiscal", "Valor Contábil"]);
    expect(screen.getByText("na mesma ordem dos dois lados")).toBeInTheDocument();
    expect(situacao()).toBe("Tudo salvo");
});

it("em uso: diz onde, com o caminho de cada uma, e não oferece excluir", async () => {
    await abrir(EM_USO);
    expect(screen.getByText("Usada em 2 regras de conciliação e 1 atribuição. Mudanças valem a partir da próxima.")).toBeInTheDocument();
    const onde = screen.getByRole("region", { name: "Onde é usada" });
    expect(within(onde).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["Razão 223 x Livro", "/regras/conciliacao/10"],
        ["Razão 224 x Livro", "/regras/conciliacao/11"],
        ["CFOP de novembro", "/atribuicoes/7"],
    ]);
    expect(onde).toHaveTextContent("Enquanto estiver em uso, ela não pode ser excluída.");
    semBotao("Excluir");
});

const outroNome = (id: number, l: "a" | "b", coluna: string, titulo: string): OutroNome => ({ id, lado: l, coluna, titulo, vistoEm: "Razão, 02/2030", tambemEm: ["Estorno por documento"] });
const comOutrosNomes = () => {
    mudarNoServidor("/keys", 500, { outrosNomes: [outroNome(1, "a", "valor", "Total"), outroNome(2, "a", "nota", "Nº da nota")] });
    mudarNoServidor("/keys", 501, { outrosNomes: [outroNome(3, "b", "nota", "NF")] });
};
const TOTAL = "Também aceita Total, como em Razão, 02/2030. Vale também em Estorno por documento.";

it("os outros nomes ficam sob a coluna de cada lado, e Remover leva o foco às colunas do lado", async () => {
    comOutrosNomes();
    const { usuario } = await abrir(EM_USO);
    const [nota, valor] = within(screen.getByRole("list", { name: "Colunas, contábil" })).getAllByText(/^(Nota Fiscal|Valor)$/).map((e) => e.closest("li")!);
    expect(within(valor).getByText(TOTAL)).toBeInTheDocument();
    expect(within(nota).getByText(/^Também aceita Nº da nota,/)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Colunas, fiscal" })).getByText(/^Também aceita NF,/)).toBeInTheDocument();
    await escrever(usuario, "Descrição", "Não salva");

    await usuario.click(botao("Remover Total de Valor"));
    await waitFor(() => expect(screen.queryByText(TOTAL)).not.toBeInTheDocument());
    expect(botao("Mudar colunas, contábil")).toHaveFocus();
    expect(screen.getAllByText(/^Também aceita/)).toHaveLength(2);
    expect(texto("Descrição")).toHaveValue("Não salva");
    expect(situacao()).toBe("Mudanças não salvas");
});

it("com a lista aberta, os outros nomes ficam sob a linha da coluna, e as marcadas e não salvas continuam", async () => {
    comOutrosNomes();
    const { usuario } = await abrir(EM_USO);
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Documento");
    expect(screen.getAllByText(/^Também aceita/)).toHaveLength(3);
    await usuario.click(botao("Remover Total de Valor"));
    await waitFor(() => expect(screen.queryByText(TOTAL)).not.toBeInTheDocument());
    expect(painel("contábil")).toHaveFocus();
    expect(escolhidas("contábil")).toEqual(["Nota Fiscal", "Valor", "Documento"]);
});

// ---------------------------------------------------------------- criar

const preencherNova = async (usuario: Usuario) => {
    await escrever(usuario, "Nome", "Documento e nota");
    await marcar(usuario, "contábil", "Documento", "Nota Fiscal");
    await marcar(usuario, "fiscal", "Entrada", "Nota Fiscal");
};
const CRIACAO = [
    ["post", "/keys", { nome: "Documento e nota", descricao: null, base_tipo: "CONTABIL", base_subtipo: null, columns: ["documento", "nota"] }],
    ["post", "/keys", { nome: "Documento e nota", descricao: null, base_tipo: "FISCAL", base_subtipo: null, columns: ["entrada", "nota"] }],
];

it("Remover um nome não troca a base que a pessoa está vendo, e a coluna desmarcada pode voltar", async () => {
    comOutrosNomes();
    const { usuario, cache } = await abrir(EM_USO);
    await mudarColunas(usuario, "contábil");
    expect(campo("Base das colunas, contábil")).toHaveTextContent("Razão 223, 11/2025");
    await usuario.click(caixa("contábil", "Valor"));
    await usuario.click(botao("Remover Nº da nota de Nota Fiscal"));
    await waitFor(() => expect(screen.queryByText(/^Também aceita Nº da nota/)).not.toBeInTheDocument());
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(campo("Base das colunas, contábil")).toHaveTextContent("Razão 223, 11/2025");
    expect(within(painel("contábil")).getAllByRole("checkbox")).toHaveLength(3);
    await marcar(usuario, "contábil", "Valor");
    expect(escolhidas("contábil")).toEqual(["Nota Fiscal", "Valor"]);
});

it("chave nova cria a contábil, a fiscal e o par, nesta ordem, com um clique duplo criando uma só", async () => {
    // A contábil mais nova é o balancete: a coluna Documento está no razão.
    const { usuario } = await abrir(NOVA);
    expect(titulo()).toBe("Nova chave");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await waitFor(() => expect(caixa("contábil", "Documento")).toBeInTheDocument());
    await preencherNova(usuario);
    expect(escolhidas("contábil")).toEqual(["Documento", "Nota Fiscal"]);
    const soltar = segurar(({ metodo }) => metodo === "post");
    await usuario.dblClick(salvar());
    await soltar();
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    const [contabil, fiscal, ligacao] = pedidos();
    expect(contabil).toEqual(["post", "/keys", { ...(CRIACAO[0][2] as object), base_subtipo: "Razão" }]);
    expect(fiscal).toEqual(CRIACAO[1]);
    expect(ligacao).toEqual(["post", "/keys-pairs", { nome: "Documento e nota", descricao: null, contabil_key_id: 105, fiscal_key_id: 106 }]);
    expect(pedidos()).toHaveLength(3);
    expect(endereco()).toBe("/regras/chaves/102");
    expect(nomesEm("Chaves")).toEqual(["Documento, falta o lado fiscal", "Documento e nota", "Nota", "Nota e valor"]);
    // Salva, ela volta a ser a conta em T.
    expect(fichas("contábil")).toEqual(["Documento", "Nota Fiscal"]);
});

const recusar = (quais: (metodo: string, url: string) => boolean) => {
    servidor.antes = ({ metodo, url }) => {
        if (quais(metodo, url)) throw recusa(500, "banco ocupado");
    };
};

it("se o par não é criado, as duas chaves são apagadas, e tentar de novo cria tudo", async () => {
    servidor.bases = servidor.bases.filter((b) => b.id !== 3);
    const { usuario } = await abrir(NOVA);
    await preencherNova(usuario);
    recusar((metodo, url) => metodo === "post" && url === "/keys-pairs");
    await usuario.click(salvar());
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível salvar: banco ocupado");
    expect(pedidos().slice(3)).toEqual([
        ["delete", "/keys/106"],
        ["delete", "/keys/105"],
    ]);
    expect(endereco()).toBe(NOVA);
    expect(escolhidas("contábil")).toEqual(["Documento", "Nota Fiscal"]);
    await waitFor(() => expect(nomesEm("Chaves")).toHaveLength(3));
    servidor.antes = () => undefined;
    await salvou(usuario);
    expect(nomesEm("Chaves")).toHaveLength(4);
});

it("se nem apagar dá certo, a tela diz o que sobrou, e a sobra aparece na lista", async () => {
    servidor.bases = servidor.bases.filter((b) => b.id !== 3);
    const { usuario } = await abrir(NOVA);
    await preencherNova(usuario);
    recusar((metodo, url) => (metodo === "post" && url === "/keys-pairs") || url === "/keys/105");
    await usuario.click(salvar());
    expect(await screen.findByRole("alert")).toHaveTextContent("O lado contábil ficou na lista");
    await waitFor(() => expect(nomesEm("Chaves")).toContain("Documento e nota, falta o lado fiscal"));
});

it("faltando o nome e as colunas, cada um diz o que falta, e o foco vai ao primeiro", async () => {
    const { usuario } = await abrir(NOVA);
    await usuario.click(salvar());
    expect(texto("Nome")).toHaveFocus();
    expect(texto("Nome")).toHaveAccessibleDescription("Dê um nome à chave.");
    expect(painel("contábil")).toHaveAccessibleDescription("Escolha as colunas.");
    await escrever(usuario, "Nome", "Nota");
    await usuario.click(salvar());
    expect(painel("contábil")).toHaveFocus();
    expect(pedidos()).toEqual([]);
});

it("lados com quantidades diferentes de colunas não salvam", async () => {
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "fiscal");
    await marcar(usuario, "fiscal", "Entrada");
    expect(screen.getByText("Falta a 2ª coluna")).toBeInTheDocument();
    await usuario.click(salvar());
    expect(screen.getByText(/^Os dois lados precisam do mesmo número de colunas/)).toHaveTextContent("Há 1 na contábil e 2 na fiscal.");
    expect(pedidos()).toEqual([]);
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Nº da nota");
    await marcar(usuario, "contábil", "Montante", "Nº da nota");
    await salvou(usuario);
});

// ---------------------------------------------------------------- escolher e ordenar

it("mover pelo teclado troca a ordem, leva o foco e diz o lugar novo", async () => {
    const { usuario } = await abrir(EM_USO);
    await mudarColunas(usuario, "fiscal");
    expect(painel("fiscal")).toHaveFocus();
    expect(caixa("fiscal", "Valor Contábil")).toBeChecked();
    expect(caixa("fiscal", "Valor Contábil")).toHaveAccessibleDescription("2ª");
    // O outro lado continua à vista, na linha da que se compara com ela.
    expect(escolhidas("contábil")).toEqual(["Nota Fiscal", "Valor"]);
    semBotao("Descer a 1ª coluna contábil");

    botao("Subir a 2ª coluna fiscal").focus();
    await usuario.keyboard("{Enter}");
    expect(escolhidas("fiscal")).toEqual(["Valor Contábil", "Nota Fiscal"]);
    expect(anuncio()).toBe("Valor Contábil agora é a 1ª coluna fiscal");
    expect(botao("Descer a 1ª coluna fiscal")).toHaveFocus();
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys/501", { columns: ["valor_contabil", "nota"] }]]);
});

it("marcar põe no fim, desmarcar tira, e os dois são ditos", async () => {
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "fiscal");
    await marcar(usuario, "fiscal", "Entrada");
    expect(anuncio()).toBe("Entrada é a 2ª coluna fiscal");
    await marcar(usuario, "fiscal", "Nota Fiscal");
    expect(anuncio()).toBe("Nota Fiscal saiu das colunas fiscais. Ficou 1.");
    expect(escolhidas("fiscal")).toEqual(["Entrada"]);
    await usuario.click(botao("Remover a 1ª coluna fiscal"));
    expect(anuncio()).toBe("Entrada saiu das colunas fiscais. Não ficou nenhuma.");
    expect(painel("fiscal")).toHaveFocus();
    await usuario.click(botao("Pronto, fiscal"));
    expect(botao("Escolher colunas, fiscal")).toHaveFocus();
    expect(screen.getByText("Nenhuma coluna escolhida")).toBeInTheDocument();
});

it("com muitas colunas há busca, uma parada só do Tab, e Enter na busca não salva", async () => {
    servidor.colunas[6] = colunas({ ...DO_LIVRO, ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`c${i}`, `Série ${i}`])) });
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "fiscal");
    const caixas = () => [...painel("fiscal").querySelectorAll<HTMLElement>("[role=checkbox]")];
    expect(caixas()).toHaveLength(43);
    expect(caixas().filter((c) => c.tabIndex === 0)).toHaveLength(1);
    await usuario.type(within(painel("fiscal")).getByRole("searchbox"), "serie 39{Enter}");
    expect(caixas().map((c) => c.getAttribute("aria-label"))).toEqual(["Série 39"]);
    expect(pedidos()).toEqual([]);
    fireEvent.click(caixas()[0]);
    // Fora da busca, a escolhida continua à vista, na linha dela.
    expect(escolhidas("fiscal")).toEqual(["Nota Fiscal", "Série 39"]);
    await usuario.type(within(painel("fiscal")).getByRole("searchbox"), "x");
    expect(within(painel("fiscal")).getByRole("status")).toHaveTextContent("Nenhuma coluna com “serie 39x” no nome.");
});

// ---------------------------------------------------------------- de que base vêm as colunas

it("propõe a base mais nova do lado que tem as colunas da chave, diz qual é, e deixa trocar", async () => {
    const { usuario } = await abrir(EM_USO);
    await mudarColunas(usuario, "contábil");
    // O balancete é mais novo, mas não tem Valor.
    expect(campo("Base das colunas, contábil")).toHaveTextContent("Razão 223, 11/2025");
    expect(await opcoesDe(usuario, "Base das colunas, contábil")).toEqual(["Balancete, 12/2025", "Razão 223, 11/2025", "Razão 223, 10/2025"]);
    await escolher(usuario, "Base das colunas, contábil", "Balancete, 12/2025");
    await waitFor(() => expect(painel("contábil")).toHaveAccessibleDescription(/^A base Balancete, 12\/2025 não tem a coluna Valor\./));
    // Ela não some, e trocar de base não é uma mudança na chave.
    expect(escolhidas("contábil")).toEqual(["Nº da nota", "Valor"]);
    expect(situacao()).toBe("Tudo salvo");
});

it("com subtipo, só as bases dele; sem nenhuma dele, oferece as do lado e diz", async () => {
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "contábil");
    expect(campo("Base das colunas, contábil")).toHaveTextContent("Balancete, 12/2025");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await waitFor(() => expect(campo("Base das colunas, contábil")).toHaveTextContent("Razão 223, 11/2025"));
    expect(await opcoesDe(usuario, "Base das colunas, contábil")).toHaveLength(2);
    await escolher(usuario, "Vale para, contábil", "Sem base");
    expect(await screen.findByText("Nenhuma base contábil do subtipo Sem base foi lida. Estas são de outros.")).toBeInTheDocument();
    expect(await opcoesDe(usuario, "Base das colunas, contábil")).toHaveLength(3);
    await escolher(usuario, "Vale para, contábil", "Todos os subtipos");
    expect(situacao()).toBe("Tudo salvo");
});

it("trocar para Todos os subtipos grava nulo", async () => {
    mudarNoServidor("/keys", 510, { base_subtipo: "Razão" });
    const { usuario } = await abrir(LIVRE);
    expect(campo("Vale para, contábil")).toHaveTextContent("Razão");
    await escolher(usuario, "Vale para, contábil", "Todos os subtipos");
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys/510", { base_subtipo: null }]]);
});

it("subtipo excluído continua na chave, e a tela diz", async () => {
    mudarNoServidor("/keys", 510, { base_subtipo: "Antigo" });
    await abrir(LIVRE);
    expect(campo("Vale para, contábil")).toHaveTextContent("Antigo");
    expect(campo("Vale para, contábil")).toHaveAccessibleDescription(/foi excluído/);
});

it("sem base do lado, mostra o que está gravado e leva a importar uma", async () => {
    servidor.bases = servidor.bases.filter((b) => b.tipo === "FISCAL");
    const { usuario } = await abrir(LIVRE);
    expect(fichas("contábil")).toEqual(["nota"]);
    await mudarColunas(usuario, "contábil");
    expect(painel("contábil")).toHaveTextContent("Nenhuma base contábil foi lida ainda.");
    expect(within(painel("contábil")).getByRole("link", { name: "Importar base contábil" })).toHaveAttribute("href", "/bases/new?lado=CONTABIL");
});

it("enquanto as colunas não chegam, diz isso", async () => {
    const soltar = segurar(({ url }) => url === "/bases/6/columns");
    montar(LIVRE);
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    expect(await screen.findByText("Carregando", { selector: "section[aria-label='Regra aberta'] p" })).toBeInTheDocument();
    await soltar();
    await waitFor(() => expect(fichas("fiscal")).toEqual(["Nota Fiscal"]));
});

// ---------------------------------------------------------------- a chave de lado dividida

const dividir = () => {
    servidor.listas["/keys"].push(lado(521, "FISCAL", "Entrada", ["entrada"]));
    servidor.listas["/keys-pairs"].push(par(52, "Por entrada", 510, 521, [USOS[0], USOS[2]]));
};

it("mudar a chave que Nota também usa pede confirmação, citando Nota", async () => {
    dividir();
    const { usuario } = await abrir("/regras/chaves/52");
    expect(screen.getByText("O lado contábil também é de Nota.")).toBeInTheDocument();
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Montante", "Nº da nota");
    await usuario.click(salvar());
    expect(await perguntou()).toHaveAccessibleName("Mudar também Nota?");
    expect(dialogo()).toHaveTextContent("Nota passa a comparar Montante com Nota Fiscal");
    expect(dialogo()).toHaveTextContent("1 regra de conciliação e 1 atribuição");
    expect(dialogo()).toHaveTextContent("Mudar só esta cria um lado contábil novo para ela e deixa a outra como está.");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Cancelar" }));
    semDialogo();
    expect(pedidos()).toEqual([]);
    expect(situacao()).toBe("Mudanças não salvas");

    await usuario.click(salvar());
    await perguntou();
    await usuario.click(within(dialogo()).getByRole("button", { name: "Mudar todas" }));
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(pedidos()).toEqual([["put", "/keys/510", { columns: ["montante"] }]]);
});

it("mudar só o nome, a descrição ou o lado que é só dela não pergunta nada", async () => {
    dividir();
    const { usuario } = await abrir("/regras/chaves/52");
    await escrever(usuario, "Nome", "Entrada");
    await escrever(usuario, "Descrição", "Para o livro");
    await mudarColunas(usuario, "fiscal");
    await marcar(usuario, "fiscal", "Valor Contábil", "Entrada");
    await salvou(usuario);
    semDialogo();
    expect(pedidos()).toEqual([
        ["put", "/keys/521", { columns: ["valor_contabil"] }],
        ["put", "/keys-pairs/52", { nome: "Entrada", descricao: "Para o livro" }],
    ]);
});

const perguntou = () => screen.findByRole("alertdialog");
const responder = async (usuario: Usuario, nome: string) => usuario.click(within(await perguntou()).getByRole("button", { name: nome }));
const botoesDaPergunta = () => within(dialogo()).getAllByRole("button").map((b) => b.textContent);
const colunasDe = (id: number) => servidor.listas["/keys"].find((k) => k.id === id)?.columns;

it("a coluna a mais deixaria a outra com lados diferentes: diz isso, e mudar só esta é a primeira saída", async () => {
    dividir();
    const { usuario } = await abrir("/regras/chaves/52");
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Montante");
    await mudarColunas(usuario, "fiscal");
    await marcar(usuario, "fiscal", "Valor Contábil");
    await usuario.click(salvar());
    expect(await perguntou()).toHaveTextContent("Nota fica com 2 colunas na contábil e 1 na fiscal, e quase nunca vai casar");
    expect(botoesDaPergunta()).toEqual(["Cancelar", "Mudar todas", "Mudar só esta"]);
    expect(within(dialogo()).getByRole("button", { name: "Cancelar" })).toHaveFocus();
    await responder(usuario, "Mudar só esta");
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(pedidos()).toEqual([
        ["post", "/keys", { nome: "Por entrada", descricao: null, base_tipo: "CONTABIL", base_subtipo: null, columns: ["nota", "montante"] }],
        ["put", "/keys/521", { columns: ["entrada", "valor_contabil"] }],
        ["put", "/keys-pairs/52", { contabil_key_id: 106 }],
    ]);
    expect(colunasDe(510)).toEqual(["nota"]);
    await waitFor(() => expect(screen.queryByText("O lado contábil também é de Nota.")).not.toBeInTheDocument());
});

it("trocar só a ordem do lado dividido diz o que a outra passa a comparar; só o subtipo não quebra ninguém", async () => {
    servidor.listas["/keys-pairs"].push(par(52, "Por valor", 500, 521));
    servidor.listas["/keys"].push(lado(521, "FISCAL", "Por valor", ["entrada", "valor_contabil"]));
    const { usuario } = await abrir("/regras/chaves/52");
    await mudarColunas(usuario, "contábil");
    await usuario.click(botao("Subir a 2ª coluna contábil"));
    await usuario.click(salvar());
    expect(await perguntou()).toHaveTextContent("Nota e valor passa a comparar Valor com Nota Fiscal e Nota Fiscal com Valor Contábil");
    await responder(usuario, "Cancelar");
    await usuario.click(botao("Descer a 1ª coluna contábil"));
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    expect(await perguntou()).toHaveTextContent("O que muda no lado contábil vale também para:Nota e valorMudar só esta");
    expect(botoesDaPergunta()).toEqual(["Cancelar", "Mudar só esta", "Mudar todas"]);
});

it("quem divide os dois lados fica igual a esta, e não quebra", async () => {
    servidor.listas["/keys-pairs"].push(par(52, "Nota de novo", 510, 511));
    const { usuario } = await abrir("/regras/chaves/52");
    for (const [l, coluna] of [["contábil", "Montante"], ["fiscal", "Valor Contábil"]] as const) {
        await mudarColunas(usuario, l);
        await marcar(usuario, l, coluna);
    }
    await usuario.click(salvar());
    expect(await perguntou()).toHaveTextContent("Nota passa a comparar Montante com Valor Contábil");
    expect(botoesDaPergunta()).toEqual(["Cancelar", "Mudar só esta", "Mudar todas"]);
});

it("se outra chave passa a dividir o lado em outra janela, salvar pergunta, com o que há agora", async () => {
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Montante", "Nº da nota");
    dividir();
    await usuario.click(salvar());
    expect(await perguntou()).toHaveAccessibleName("Mudar também Por entrada?");
    expect(pedidos()).toEqual([]);
    // Outra ainda entra com a pergunta aberta: a resposta não vale para ela.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    servidor.listas["/keys-pairs"].push(par(53, "Mais uma", 510, 521));
    await responder(usuario, "Mudar todas");
    await waitFor(() => expect(dialogo()).toHaveAccessibleName("Mudar também Por entrada e Mais uma?"));
    expect(pedidos()).toEqual([]);
    await responder(usuario, "Mudar todas");
    await waitFor(() => expect(pedidos()).toEqual([["put", "/keys/510", { columns: ["montante"] }]]));
});

const REGRAS = "/configs/conciliacao";
const recusarLeitura = (url: string) => {
    servidor.antes = (pedido) => {
        if (pedido.metodo === "get" && pedido.url === url) throw recusa(500, "banco ocupado");
    };
};

it("enquanto as regras não chegam, nada é dito do uso; se não chegam, diz isso e tenta de novo", async () => {
    servidor.listas[REGRAS].push(SEPARADA);
    const soltar = segurar(({ url }) => url === REGRAS);
    const { usuario, cache } = montar(LIVRE);
    expect(await screen.findByText("Vendo onde ela é usada", undefined, { timeout: 5_000 })).toBeInTheDocument();
    expect(screen.queryByText(/Ainda não é usada/)).not.toBeInTheDocument();
    await soltar();
    expect(await screen.findByText(/^Só um dos lados é usado, em 1 regra/)).toBeInTheDocument();

    recusarLeitura(REGRAS);
    await act(() => cache.resetQueries({ queryKey: ["configsConciliacao"] }).catch(() => undefined));
    expect(await screen.findByText(/^Não foi possível ver onde ela é usada: banco ocupado/)).toBeInTheDocument();
    expect(screen.queryByText(/Ainda não é usada/)).not.toBeInTheDocument();
    servidor.antes = () => undefined;
    await usuario.click(within(aberta()).getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(/^Só um dos lados é usado, em 1 regra/)).toBeInTheDocument();
});

it.each([REGRAS, "/keys", "/keys-pairs"])("sem conseguir ler %s, não muda um lado nem exclui; o nome muda", async (url) => {
    servidor.listas[REGRAS].push(SEPARADA);
    const { usuario } = await abrir(LIVRE);
    recusarLeitura(url);
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    expect(await screen.findByText("Não foi possível conferir quem mais usa esta chave, e nada foi salvo: banco ocupado")).toBeInTheDocument();
    await usuario.click(botao("Excluir"));
    expect(await screen.findByText("Não foi possível conferir quem usa esta chave, e nada foi excluído: banco ocupado")).toBeInTheDocument();
    semDialogo();
    expect(pedidos()).toEqual([]);
    await escolher(usuario, "Vale para, contábil", "Todos os subtipos");
    await escrever(usuario, "Nome", "Nota nova");
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys-pairs/51", { nome: "Nota nova" }]]);
});

it("a resposta do par se perde: a tela o reconhece, e não cria outro", async () => {
    servidor.bases = servidor.bases.filter((b) => b.id !== 3);
    const { usuario } = await abrir(NOVA);
    await preencherNova(usuario);
    servidor.depois = ({ metodo, url }) => {
        if (metodo === "post" && url === "/keys-pairs") throw new Error("Network Error");
    };
    await salvou(usuario);
    expect(endereco()).toBe("/regras/chaves/102");
    expect(pedidos()).toHaveLength(3);
});

it("a coluna que o app ainda não criou nesta base aparece pelo nome da que lhe dá origem", async () => {
    mudarNoServidor("/keys", 500, { columns: ["nota", "abs_valor"] });
    await abrir(EM_USO);
    expect(fichas("contábil")).toEqual(["Nota Fiscal", "ABS de Valor"]);
});

it("com a lista aberta, o erro vem antes dela, e ela vem antes das linhas das escolhidas", async () => {
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "fiscal");
    await usuario.click(caixa("fiscal", "Nota Fiscal"));
    await usuario.click(salvar());
    const vemAntes = (x: Element, y: Element) => expect(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    vemAntes(screen.getByText("Escolha as colunas."), painel("fiscal"));
    vemAntes(painel("fiscal"), screen.getByText("1ª coluna contábil:"));
});

const SEPARADA = { id: 14, nome: "Regra antiga", keys: [{ keys_pair_id: null, contabil_key_id: 510, fiscal_key_id: 501 }] };

it("a regra que cita os lados separados diz o que ela passa a comparar", async () => {
    servidor.listas["/configs/conciliacao"].push(SEPARADA);
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Montante", "Nº da nota");
    await usuario.click(salvar());
    expect(await perguntou()).toHaveTextContent("a regra Regra antiga fica com 1 coluna na contábil e 2 na fiscal, e quase nunca vai casar");
    expect(botoesDaPergunta()).toEqual(["Cancelar", "Mudar todas", "Mudar só esta"]);
});

it("a regra que cita um lado sozinho também é dita, ao mudar e ao excluir", async () => {
    servidor.listas["/configs/conciliacao"].push(SEPARADA);
    const { usuario } = await abrir(LIVRE);
    const onde = screen.getByRole("region", { name: "Onde é usada" });
    expect(onde).toHaveTextContent("Regra antiga, só o lado contábil");
    expect(screen.getByText("Só um dos lados é usado, em 1 regra de conciliação. Mudanças valem a partir da próxima.")).toBeInTheDocument();
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    expect(await perguntou()).toHaveAccessibleName("Mudar também a regra Regra antiga?");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Cancelar" }));
    await usuario.click(botao("Excluir"));
    expect(await perguntou()).toHaveTextContent("O lado contábil fica, porque a regra Regra antiga o usa. As colunas do lado fiscal vão junto.");
});

// ---------------------------------------------------------------- salvar em partes, e outra janela

it("se o segundo pedido falha, diz o que foi salvo e o que não foi, e tentar de novo manda só o resto", async () => {
    const { usuario } = await abrir(LIVRE);
    await escolher(usuario, "Vale para, contábil", "Razão");
    await escolher(usuario, "Vale para, fiscal", "Entradas");
    recusar((metodo, url) => metodo === "put" && url === "/keys/511");
    await usuario.click(salvar());
    expect(await screen.findByRole("alert")).toHaveTextContent("O lado contábil já foi salvo. Falta salvar o lado fiscal: banco ocupado");
    expect(situacao()).toBe("Mudanças não salvas");
    expect(screen.queryByText(/em outra janela/)).not.toBeInTheDocument();
    servidor.antes = () => undefined;
    servidor.pedidos.length = 0;
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys/511", { base_subtipo: "Entradas" }]]);
});

it("um lado mudado em outra janela é dito antes de salvar por cima", async () => {
    const { usuario } = await abrir(LIVRE);
    await escrever(usuario, "Nome", "Minha nota");
    mudarNoServidor("/keys", 511, { columns: ["entrada"] });
    await usuario.click(salvar());
    expect(await screen.findByText(/^Esta chave foi mudada em outra janela/)).toBeInTheDocument();
    expect(pedidos()).toEqual([]);
    await usuario.click(botao("Descartar minhas mudanças"));
    expect(fichas("fiscal")).toEqual(["Entrada"]);
});

it("excluída em outra janela: salvar cria outra inteira, com os dois lados", async () => {
    const { usuario } = await abrir(LIVRE);
    await escrever(usuario, "Nome", "Minha nota");
    servidor.listas["/keys-pairs"] = servidor.listas["/keys-pairs"].filter((p) => p.id !== 51);
    servidor.listas["/keys"] = servidor.listas["/keys"].filter((k) => k.id < 510);
    await usuario.click(salvar());
    expect(await screen.findByText(/^Esta chave foi excluída em outra janela/)).toBeInTheDocument();
    await salvou(usuario);
    expect(pedidos().map(([metodo, url]) => `${metodo} ${url}`)).toEqual(["post /keys", "post /keys", "post /keys-pairs"]);
});

// ---------------------------------------------------------------- a avulsa

it("a avulsa aparece na lista com o lado que falta, e abre em endereço que nenhum par usa", async () => {
    servidor.listas["/keys"].push(lado(50, "FISCAL", "Entrada", ["entrada"]));
    const daChave = (nome: RegExp) => within(grupo("Chaves")).getByRole("link", { name: nome });
    const { usuario } = await abrir(EM_USO);
    expect(nomesEm("Chaves")).toEqual(["Documento, falta o lado fiscal", "Entrada, falta o lado contábil", "Nota", "Nota e valor"]);
    await usuario.click(daChave(/^Entrada/));
    expect(endereco()).toBe("/regras/chaves/-50");
    expect(titulo()).toBe("Entrada");
    expect(fichas("fiscal")).toEqual(["Entrada"]);
    expect(within(grupo("Chaves")).getAllByRole("link", { current: "page" })).toEqual([daChave(/^Entrada/)]);
});

it("Completar cria o outro lado e o par, e não mexe na chave que já existia", async () => {
    const { usuario } = await abrir(AVULSA);
    expect(aberta()).toHaveTextContent("Falta o lado fiscal.");
    await usuario.click(botao("Completar o lado fiscal"));
    expect(painel("fiscal")).toHaveFocus();
    await usuario.click(salvar());
    expect(painel("fiscal")).toHaveAccessibleDescription("Escolha as colunas.");
    await escolher(usuario, "Vale para, fiscal", "Entradas");
    await marcar(usuario, "fiscal", "Entrada");
    await salvou(usuario);
    expect(pedidos()).toEqual([
        ["post", "/keys", { nome: "Documento", descricao: null, base_tipo: "FISCAL", base_subtipo: "Entradas", columns: ["entrada"] }],
        ["post", "/keys-pairs", { nome: "Documento", descricao: null, contabil_key_id: 12, fiscal_key_id: 105 }],
    ]);
    expect(endereco()).toBe("/regras/chaves/102");
    expect(nomesEm("Chaves")).toEqual(["Documento", "Nota", "Nota e valor"]);
});

it("a avulsa também muda sem ser completada, e dá para desistir de completar", async () => {
    const { usuario } = await abrir(AVULSA);
    await usuario.click(botao("Completar o lado fiscal"));
    await marcar(usuario, "fiscal", "Entrada");
    await usuario.click(botao("Deixar sem o lado fiscal"));
    expect(situacao()).toBe("Tudo salvo");
    expect(botao("Completar o lado fiscal")).toHaveFocus();
    await escrever(usuario, "Nome", "Documento do razão");
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys/12", { nome: "Documento do razão" }]]);
    expect(endereco()).toBe(AVULSA);
});

it("a avulsa que ninguém usa se exclui sozinha", async () => {
    const { usuario } = await abrir(AVULSA);
    await usuario.click(botao("Excluir"));
    expect(await perguntou()).toHaveTextContent("Nenhuma regra usa esta chave.");
    await usuario.click(botao("Excluir chave"));
    await waitFor(() => expect(pedidos()).toEqual([["delete", "/keys/12"]]));
    await waitFor(() => expect(nomesEm("Chaves")).toEqual(["Nota", "Nota e valor"]));
});

it("a avulsa que uma regra antiga usa diz qual, e não se exclui", async () => {
    servidor.listas["/configs/conciliacao"].push({ ...SEPARADA, keys: [{ keys_pair_id: null, contabil_key_id: 12, fiscal_key_id: 501 }] });
    await abrir(AVULSA);
    expect(screen.getByText("Usada em 1 regra de conciliação. Mudanças valem a partir da próxima.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Onde é usada" })).getByRole("link", { name: "Regra antiga" })).toHaveAttribute("href", "/regras/conciliacao/14");
    semBotao("Excluir");
});

it("se outra janela já a completou, salvar não cria um segundo par: diz qual ela é", async () => {
    const { usuario } = await abrir(AVULSA);
    await usuario.click(botao("Completar o lado fiscal"));
    await marcar(usuario, "fiscal", "Entrada");
    servidor.listas["/keys-pairs"].push(par(53, "Completada lá", 12, 511));
    await usuario.click(salvar());
    const recado = await screen.findByText(/^Esta chave já foi completada em outra janela/);
    expect(within(recado).getByRole("link", { name: "Completada lá" })).toHaveAttribute("href", "/regras/chaves/53");
    expect(pedidos()).toEqual([]);
});

// ---------------------------------------------------------------- excluir

it("excluir diz que os dois lados vão junto, e recarrega", async () => {
    const { usuario } = await abrir(LIVRE);
    expect(screen.getByText("Ainda não é usada em nenhuma regra nem atribuição.")).toBeInTheDocument();
    await usuario.click(botao("Excluir"));
    expect(await perguntou()).toHaveAccessibleName("Excluir Nota?");
    expect(dialogo()).toHaveTextContent("As colunas dos dois lados vão junto.");
    await usuario.click(botao("Excluir chave"));
    await waitFor(() => expect(nomesEm("Chaves")).toEqual(["Documento, falta o lado fiscal", "Nota e valor"]));
    expect(pedidos()).toEqual([["delete", "/keys-pairs/51"]]);
});

it("o lado que outra chave usa fica, e o diálogo diz de quem ele é", async () => {
    dividir();
    const { usuario } = await abrir(LIVRE);
    await usuario.click(botao("Excluir"));
    expect(await perguntou()).toHaveTextContent("O lado contábil fica, porque também é de Por entrada. As colunas do lado fiscal vão junto.");
});

it("se alguém passou a usá-la, o app recusa, o diálogo diz por quê, e Excluir sai da tela", async () => {
    const { usuario } = await abrir(LIVRE);
    await usuario.click(botao("Excluir"));
    await perguntou();
    mudarNoServidor("/keys-pairs", 51, { usos: [USOS[0]] });
    servidor.antes = ({ metodo }) => {
        if (metodo === "delete") throw recusa(409, 'Não dá para excluir: em uso por configuração "Razão 223 x Livro".');
    };
    await usuario.click(botao("Excluir chave"));
    expect(await within(dialogo()).findByRole("alert")).toHaveTextContent("Razão 223 x Livro");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Manter" }));
    await waitFor(() => semBotao("Excluir"));
    expect(screen.getByRole("region", { name: "Onde é usada" })).toHaveTextContent("Razão 223 x Livro");
});

// ---------------------------------------------------------------- dados antigos

it("chave antiga com números diferentes abre, diz isso, e muda de nome", async () => {
    mudarNoServidor("/keys", 511, { columns: ["nota", "entrada"] });
    const { usuario } = await abrir(LIVRE);
    expect(screen.getByText(/São 1 coluna na contábil e 2 na fiscal/)).toBeInTheDocument();
    await escrever(usuario, "Nome", "Nota antiga");
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys-pairs/51", { nome: "Nota antiga" }]]);
});

it("chave que perdeu um lado abre com ele vazio, muda de nome e pode ser completada", async () => {
    servidor.listas["/keys"] = servidor.listas["/keys"].filter((k) => k.id !== 511);
    const { usuario } = await abrir(LIVRE);
    expect(nomesEm("Chaves")).toContain("Nota, falta o lado fiscal");
    await escrever(usuario, "Nome", "Nota antiga");
    await salvou(usuario);
    await usuario.click(botao("Completar o lado fiscal"));
    await marcar(usuario, "fiscal", "Nota Fiscal");
    await salvou(usuario);
    expect(pedidos()).toEqual([
        ["put", "/keys-pairs/51", { nome: "Nota antiga" }],
        ["post", "/keys", expect.objectContaining({ base_tipo: "FISCAL", columns: ["nota"] })],
        ["put", "/keys-pairs/51", { fiscal_key_id: 104 }],
    ]);
    expect(nomesEm("Chaves")).toContain("Nota antiga");
});

it("chave cadastrada no lado errado diz isso", async () => {
    mudarNoServidor("/keys", 510, { base_tipo: "FISCAL" });
    await abrir(LIVRE);
    expect(aberta()).toHaveTextContent("Este lado aponta para uma chave fiscal.");
});

it("duas de mesmo nome são aceitas, como no app, e a lista diz quando cada uma foi criada", async () => {
    mudarNoServidor("/keys-pairs", 50, { created_at: "2025-11-03 10:00:00" });
    mudarNoServidor("/keys-pairs", 51, { created_at: "2025-12-04 10:00:00" });
    const { usuario } = await abrir(LIVRE);
    await escrever(usuario, "Nome", "Nota e valor");
    await salvou(usuario);
    expect(nomesEm("Chaves").slice(1)).toEqual(["Nota e valor, criada em 03/11/2025", "Nota e valor, criada em 04/12/2025"]);
});

// ---------------------------------------------------------------- o caminho de volta

it("criada a partir de uma regra, a chave está lá para escolher ao voltar", async () => {
    servidor.listas["/keys-pairs"] = [];
    servidor.listas["/keys"] = [];
    servidor.bases = servidor.bases.filter((b) => b.id !== 3);
    const { usuario } = await abrir("/regras/conciliacao/nova");
    await usuario.click(within(aberta()).getByRole("link", { name: "Criar chave" }));
    expect(endereco()).toBe(NOVA);
    await screen.findByRole("heading", { level: 1, name: "Nova chave" });
    await waitFor(() => expect(caixa("contábil", "Documento")).toBeInTheDocument());
    await waitFor(() => expect(caixa("fiscal", "Entrada")).toBeInTheDocument());
    await preencherNova(usuario);
    await salvou(usuario);
    const listasPedidas = () => servidor.pedidos.filter((p) => p.url === "/keys-pairs" && p.metodo === "get").length;
    await waitFor(() => expect(listasPedidas()).toBeGreaterThan(1));
    await act(async () => {});
    await usuario.click(botao("Voltar para a regra"));
    expect(endereco()).toBe("/regras/conciliacao/nova");
    await usuario.click(await screen.findByRole("combobox", { name: "1ª chave" }));
    expect(await screen.findByRole("option", { name: "Documento e nota" })).toBeInTheDocument();
});

it("se as chaves mudam na lista, a tela aberta sem mudanças acompanha", async () => {
    const { cache } = await abrir(LIVRE);
    mudarNoServidor("/keys", 511, { columns: ["entrada"] });
    await voltarParaAJanela(cache);
    await waitFor(() => expect(fichas("fiscal")).toEqual(["Entrada"]));
});

// ---------------------------------------------------------------- a pessoa age enquanto a tela confere

const segurarRegras = () => segurar(({ metodo, url }) => metodo === "get" && url === REGRAS);
type Cache = Awaited<ReturnType<typeof abrir>>["cache"];
/** Tudo o que ainda ia acontecer depois da leitura já aconteceu. */
const assentar = async (cache: Cache) => {
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    await act(() => new Promise<void>((ok) => setTimeout(ok, 50)));
};
const conferindo = async (usuario: Usuario) => {
    await usuario.click(salvar());
    expect(situacao()).toBe("Conferindo");
};
const voltarNoNavegador = () => fireEvent.click(screen.getByText("Voltar do navegador"));

it.each([
    ["que só ela usa", LIVRE, false],
    ["dividida", "/regras/chaves/52", true],
])("chave %s: quem sai e descarta durante a conferência não salva nada, nem vê a pergunta depois", async (_, rota, dividida) => {
    if (dividida) dividir();
    const { usuario, cache } = await abrir(rota);
    await escolher(usuario, "Vale para, contábil", "Razão");
    const soltar = segurarRegras();
    await conferindo(usuario);
    await usuario.click(naLista("Nota e valor"));
    expect(dialogo()).toHaveAccessibleName("Sair sem salvar?");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(endereco()).toBe(EM_USO));
    await soltar();
    await assentar(cache);
    expect(pedidos()).toEqual([]);
    semDialogo();
    expect(endereco()).toBe(EM_USO);
});

it("quem volta pelo navegador durante a conferência, ou com a pergunta respondida, não salva nada", async () => {
    dividir();
    const { usuario, cache } = await abrir("/regras/chaves/52");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    await perguntou();
    const soltar = segurarRegras();
    await responder(usuario, "Mudar todas");
    voltarNoNavegador();
    await usuario.click(within(await screen.findByRole("alertdialog", { name: "Sair sem salvar?" })).getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(endereco()).toBe("/bases"));
    await soltar();
    await assentar(cache);
    expect(pedidos()).toEqual([]);
});

it("quem desfaz a mudança durante a conferência não salva nada", async () => {
    const { usuario, cache } = await abrir(LIVRE);
    await escolher(usuario, "Vale para, contábil", "Razão");
    const soltar = segurarRegras();
    await conferindo(usuario);
    await escolher(usuario, "Vale para, contábil", "Todos os subtipos");
    await soltar();
    await assentar(cache);
    expect(pedidos()).toEqual([]);
    expect(situacao()).toBe("Tudo salvo");
});

it("um diálogo por vez: a pergunta de salvar espera a de sair", async () => {
    dividir();
    const { usuario, cache } = await abrir("/regras/chaves/52");
    await escolher(usuario, "Vale para, contábil", "Razão");
    const soltar = segurarRegras();
    await conferindo(usuario);
    await usuario.click(naLista("Nota e valor"));
    await soltar();
    await assentar(cache);
    expect(screen.getAllByRole("alertdialog", { hidden: true })).toHaveLength(1);
    expect(dialogo()).toHaveAccessibleName("Sair sem salvar?");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Continuar editando" }));
    await waitFor(() => expect(dialogo()).toHaveAccessibleName("Mudar também Nota?"));
    await waitFor(() => expect(within(dialogo()).getByRole("button", { name: "Cancelar" })).toHaveFocus());
    expect(pedidos()).toEqual([]);
});

it("a coluna que saiu durante a conferência conta: lados diferentes não salvam, nem abrem a pergunta", async () => {
    dividir();
    const { usuario, cache } = await abrir("/regras/chaves/52");
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Montante");
    await mudarColunas(usuario, "fiscal");
    await marcar(usuario, "fiscal", "Valor Contábil");
    const soltar = segurarRegras();
    await conferindo(usuario);
    await marcar(usuario, "fiscal", "Valor Contábil");
    await soltar();
    await assentar(cache);
    semDialogo();
    expect(screen.getByText(/^Os dois lados precisam do mesmo número de colunas/)).toBeInTheDocument();
    expect(painel("fiscal")).toHaveFocus();
    expect(pedidos()).toEqual([]);
});

it.each(["o nome", "as colunas"])("quem apaga %s durante a conferência é avisado pela tela", async (oQue) => {
    const { usuario, cache } = await abrir(LIVRE);
    await escolher(usuario, "Vale para, contábil", "Razão");
    await mudarColunas(usuario, "contábil");
    const soltar = segurarRegras();
    await conferindo(usuario);
    if (oQue === "o nome") await escrever(usuario, "Nome", "");
    else await marcar(usuario, "contábil", "Nota Fiscal");
    await soltar();
    await assentar(cache);
    expect(screen.getByText(oQue === "o nome" ? "Dê um nome à chave." : "Escolha as colunas.")).toBeInTheDocument();
    expect(pedidos()).toEqual([]);
});

it("a pergunta é sobre o que está na tela quando ela abre, e é isso que se salva, uma vez só", async () => {
    dividir();
    const { usuario } = await abrir("/regras/chaves/52");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await mudarColunas(usuario, "contábil");
    const soltar = segurarRegras();
    await conferindo(usuario);
    await escolher(usuario, "Vale para, contábil", "Todos os subtipos");
    await marcar(usuario, "contábil", "Montante", "Nº da nota");
    await escrever(usuario, "Nome", "Por montante");
    await usuario.dblClick(salvar());
    await soltar();
    expect(await perguntou()).toHaveTextContent("Nota passa a comparar Montante com Nota Fiscal");
    await responder(usuario, "Mudar todas");
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(pedidos()).toEqual([
        ["put", "/keys/510", { columns: ["montante"] }],
        ["put", "/keys-pairs/52", { nome: "Por montante" }],
    ]);
});

it("quem só mudava o nome e, durante a leitura, muda o lado dividido também é perguntado", async () => {
    dividir();
    const { usuario } = await abrir("/regras/chaves/52");
    await escrever(usuario, "Nome", "Outra");
    const soltar = segurar(({ metodo, url }) => metodo === "get" && url === "/keys-pairs/52");
    await usuario.click(salvar());
    await escolher(usuario, "Vale para, contábil", "Razão");
    await soltar();
    expect(await perguntou()).toHaveAccessibleName("Mudar também Nota?");
    expect(pedidos()).toEqual([]);
});

it("se outra janela muda esta chave com a pergunta aberta, confirmar não salva por cima", async () => {
    dividir();
    const { usuario, cache } = await abrir("/regras/chaves/52");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    await perguntou();
    mudarNoServidor("/keys", 521, { columns: ["valor_contabil"] });
    await voltarParaAJanela(cache);
    await responder(usuario, "Mudar todas");
    await waitFor(semDialogo);
    expect(await screen.findByText(/^Esta chave foi mudada em outra janela/)).toBeInTheDocument();
    expect(pedidos()).toEqual([]);
});

it.each(["Mudar todas", "Mudar só esta"])("se outra janela exclui esta chave com a pergunta aberta, %s não cria outra", async (resposta) => {
    dividir();
    const { usuario, cache } = await abrir("/regras/chaves/52");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    await perguntou();
    servidor.listas["/keys-pairs"] = servidor.listas["/keys-pairs"].filter((p) => p.id !== 52);
    await voltarParaAJanela(cache);
    await responder(usuario, resposta);
    await waitFor(semDialogo);
    expect(await screen.findByText(/^Esta chave foi excluída em outra janela\. Salvar cria outra com o que está aqui\./)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Vale para, contábil" })).toHaveTextContent("Razão");
    expect(pedidos()).toEqual([]);
});

it("quem sai enquanto se confere a exclusão não vê a pergunta depois", async () => {
    const { usuario, cache } = await abrir(LIVRE);
    await escrever(usuario, "Nome", "Outra");
    const soltar = segurarRegras();
    await usuario.click(botao("Excluir"));
    await usuario.click(naLista("Nota e valor"));
    await soltar();
    await assentar(cache);
    expect(screen.getAllByRole("alertdialog", { hidden: true })).toHaveLength(1);
    expect(dialogo()).toHaveAccessibleName("Sair sem salvar?");
    await usuario.click(within(dialogo()).getByRole("button", { name: "Descartar" }));
    await waitFor(semDialogo);
    await assentar(cache);
    semDialogo();
    expect(endereco()).toBe(EM_USO);
});

it("mudar só o nome da avulsa não precisa dos pares", async () => {
    const { usuario } = await abrir(AVULSA);
    recusarLeitura("/keys-pairs");
    await escrever(usuario, "Nome", "Outro documento");
    await salvou(usuario);
    expect(pedidos()).toEqual([["put", "/keys/12", { nome: "Outro documento" }]]);
});

it("a regra com mais de uma chave diz o que muda em cada uma", async () => {
    servidor.listas["/keys"].push(lado(521, "FISCAL", "Entrada", ["entrada"]));
    const separada = (contabil_key_id: number, fiscal_key_id: number, ordem: number) => ({ keys_pair_id: null, contabil_key_id, fiscal_key_id, ordem });
    servidor.listas[REGRAS].push({ ...SEPARADA, keys: [separada(510, 501, 1), separada(500, 501, 2), separada(510, 521, 3)] });
    const { usuario } = await abrir(LIVRE);
    await mudarColunas(usuario, "contábil");
    await marcar(usuario, "contábil", "Montante", "Nº da nota");
    await usuario.click(salvar());
    expect(await perguntou()).toHaveTextContent(
        "a regra Regra antiga na 1ª chave fica com 1 coluna na contábil e 2 na fiscal, e quase nunca vai casar; na 3ª chave passa a comparar Montante com Entrada",
    );
});

it("com a primeira gravação já enviada, quem sai não deixa a mudança pela metade", async () => {
    const { usuario } = await abrir(LIVRE);
    await escolher(usuario, "Vale para, contábil", "Razão");
    await escrever(usuario, "Nome", "Outra");
    const soltar = segurar(({ metodo, url }) => metodo === "put" && url === "/keys/510");
    await usuario.click(salvar());
    await waitFor(() => expect(pedidos()).toHaveLength(1));
    voltarNoNavegador();
    await usuario.click(within(await screen.findByRole("alertdialog", { name: "Sair sem salvar?" })).getByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(endereco()).toBe("/bases"));
    await soltar();
    await waitFor(() => expect(pedidos().map(([, url]) => url)).toEqual(["/keys/510", "/keys-pairs/51"]));
});

it("a pergunta respondida não fecha enquanto confere, e a cancelada não salva", async () => {
    dividir();
    const { usuario, cache } = await abrir("/regras/chaves/52");
    await escolher(usuario, "Vale para, contábil", "Razão");
    await usuario.click(salvar());
    await perguntou();
    await usuario.keyboard("{Escape}");
    await waitFor(semDialogo);
    await assentar(cache);
    expect(pedidos()).toEqual([]);
    await usuario.click(salvar());
    await perguntou();
    const soltar = segurarRegras();
    await responder(usuario, "Mudar todas");
    await usuario.keyboard("{Escape}");
    expect(dialogo()).toBeInTheDocument();
    await soltar();
    await waitFor(semDialogo);
    expect(pedidos()).toHaveLength(1);
});
