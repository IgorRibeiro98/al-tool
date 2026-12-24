import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
    abrir,
    campo,
    colunas,
    dialogo,
    endereco,
    enviados,
    escolher,
    escrever,
    mudarNoServidor,
    opcoesDe,
    prepararServidor,
    salvar,
    servidor,
    situacao,
} from "./apoio.test.util";

// São formulários inteiros, com muitas escolhas: com a máquina ocupada, passam dos 5 s de costume.
vi.setConfig({ testTimeout: 20_000 });
vi.mock("@/services/api", () => ({ API_BASE_URL: "/api", default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

const DO_RAZAO = { data: "Data", nota: "Nota Fiscal", fornecedor: "Fornecedor", historico: "Histórico" };
const DO_LIVRO = { entrada: "Entrada", nota: "Nota", fornecedor: "Fornecedor", cfop: "CFOP" };
const MAPA = {
    id: 40,
    nome: "Entradas para Razão",
    base_contabil_id: 2,
    base_fiscal_id: 6,
    mapeamentos: [
        { coluna_contabil: "data", coluna_fiscal: "entrada" },
        { coluna_contabil: "historico", coluna_fiscal: "cfop" },
    ],
    usos: 2,
    usos_sem_copia: 0,
};

beforeEach(() => {
    prepararServidor();
    servidor.colunas = {
        1: colunas(DO_RAZAO),
        2: colunas(DO_RAZAO),
        3: colunas({ data: "Data", cfop: "CFOP" }),
        4: colunas({ data: "Data de entrada", cfop: "CFOP" }),
        6: colunas(DO_LIVRO),
    };
    servidor.listas["/configs/mapeamento"] = [MAPA];
});
afterEach(() => vi.restoreAllMocks());

const mudarMapa = (campos: object) => mudarNoServidor("/configs/mapeamento", 40, campos);
const ABERTO = "/regras/mapeamento/40";
const NOVO = "/regras/mapeamento/nova";
const BASE_A = "Base do mapeamento, contábil";
const BASE_B = "Base do mapeamento, fiscal";
const botao = (nome: string) => screen.getByRole("button", { name: nome });
const lado = (qual: string) => screen.queryAllByRole("combobox", { name: new RegExp(`^Par \\d+, ${qual}$`) }).map((c) => c.textContent);
const pares = () => lado("contábil").map((a, i) => [a, lado("fiscal")[i]]);
const corpo = (metodo: "put" | "post") => enviados(metodo).at(-1)!.corpo as Record<string, unknown>;
type Usuario = ReturnType<typeof userEvent.setup>;
const salvou = async (usuario: Usuario) => {
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
};
const escolherAsBases = async (usuario: Usuario, a = "Razão 223, 11/2025", b = "Livro de Entradas, 11/2025") => {
    await escolher(usuario, BASE_A, a);
    await escolher(usuario, BASE_B, b);
};

it("novo: os pares de mesmo nome entram sozinhos, com uma frase, e vão os mesmos que hoje", async () => {
    const { usuario } = await abrir(NOVO);
    expect(pares()).toEqual([]);
    expect(screen.getByText("Escolha as duas bases para juntar as colunas")).toBeInTheDocument();
    await escolherAsBases(usuario);
    await waitFor(() =>
        expect(pares()).toEqual([
            ["Nota Fiscal", "Nota"],
            ["Fornecedor", "Fornecedor"],
        ]),
    );
    expect(screen.getByText("2 pares achados pelo nome")).toBeInTheDocument();
    expect(screen.getByText("confira, e mude o que não servir")).toBeInTheDocument();
    expect(screen.getByText("Chaves e valor já entram sozinhos, e não se separam aqui.")).toBeInTheDocument();
    // Remover o par não basta: o Comparativo junta as de mesmo nome.
    expect(screen.getByText("Colunas de mesmo nome ficam juntas mesmo sem o par. Para separar, junte a contábil com outra fiscal.")).toBeInTheDocument();

    await escrever(usuario, "Nome", "Padrão");
    await usuario.click(salvar());
    await waitFor(() => expect(endereco()).toMatch(/^\/regras\/mapeamento\/10\d$/));
    expect(enviados("post")).toEqual([
        {
            metodo: "post",
            url: "/configs/mapeamento",
            corpo: {
                nome: "Padrão",
                base_contabil_id: 2,
                base_fiscal_id: 6,
                mapeamentos: [
                    { coluna_contabil: "nota", coluna_fiscal: "nota" },
                    { coluna_contabil: "fornecedor", coluna_fiscal: "fornecedor" },
                ],
            },
        },
    ]);
});

it("adicionar oferece só as contábeis sem par, com o foco nela; remover leva o foco ao vizinho", async () => {
    const { usuario } = await abrir(ABERTO);
    expect(pares()).toEqual([
        ["Data", "Entrada"],
        ["Histórico", "CFOP"],
    ]);
    await usuario.click(botao("Adicionar par"));
    expect(campo("Par 3, contábil")).toHaveFocus();
    expect(await opcoesDe(usuario, "Par 3, contábil")).toEqual(["Nota Fiscal", "Fornecedor"]);
    // A que já é deste par continua entre as dele.
    expect(await opcoesDe(usuario, "Par 1, contábil")).toEqual(["Data", "Nota Fiscal", "Fornecedor"]);
    await escolher(usuario, "Par 3, contábil", "Fornecedor");
    await usuario.click(salvar());
    expect(campo("Par 3, fiscal")).toHaveFocus();
    expect(campo("Par 3, fiscal")).toHaveAccessibleDescription("Escolha a coluna.");
    await escolher(usuario, "Par 3, fiscal", "CFOP"); // a mesma fiscal pode servir a duas
    await usuario.click(botao("Remover o par 1"));
    expect(campo("Par 1, contábil")).toHaveFocus();
    await salvou(usuario);
    expect(corpo("put")).toEqual({
        nome: "Entradas para Razão",
        base_contabil_id: 2,
        base_fiscal_id: 6,
        mapeamentos: [
            { coluna_contabil: "historico", coluna_fiscal: "cfop" },
            { coluna_contabil: "fornecedor", coluna_fiscal: "cfop" },
        ],
    });
});

it("sem nenhum par não salva, e diz por quê no lugar", async () => {
    const { usuario } = await abrir(ABERTO);
    await usuario.click(botao("Remover o par 2"));
    await usuario.click(botao("Remover o par 1"));
    expect(botao("Adicionar par")).toHaveFocus();
    await usuario.click(salvar());
    expect(enviados("put")).toHaveLength(0);
    expect(botao("Adicionar par")).toHaveFocus();
    expect(botao("Adicionar par")).toHaveAccessibleDescription("Um mapeamento precisa de pelo menos um par.");
});

it("quando todas as contábeis têm par, não oferece outro", async () => {
    mudarMapa({ mapeamentos: Object.keys(DO_RAZAO).map((coluna_contabil) => ({ coluna_contabil, coluna_fiscal: "cfop" })) });
    await abrir(ABERTO);
    expect(screen.getByText("Todas as colunas contábeis já têm par")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Adicionar par" })).not.toBeInTheDocument();
});

it("par gravado com coluna que a base não tem continua à vista, não se perde e pode ser removido", async () => {
    mudarMapa({ mapeamentos: [...MAPA.mapeamentos, { coluna_contabil: "centro", coluna_fiscal: "nota" }] });
    const { usuario } = await abrir(ABERTO);
    expect(campo("Par 3, contábil")).toHaveTextContent("centro");
    expect(campo("Par 3, contábil")).toHaveAccessibleDescription("Esta base não tem a coluna centro. Escolha outra ou remova o par.");
    await escrever(usuario, "Nome", "Outro");
    await salvou(usuario);
    expect(corpo("put").mapeamentos).toHaveLength(3);
    await usuario.click(botao("Remover o par 3"));
    await salvou(usuario);
    expect(corpo("put").mapeamentos).toEqual(MAPA.mapeamentos);
});

it("trocar a base mantém os pares que existem na nova, e os outros saem de uma vez", async () => {
    mudarMapa({ mapeamentos: [...MAPA.mapeamentos, { coluna_contabil: "fornecedor", coluna_fiscal: "fornecedor" }] });
    const { usuario } = await abrir(ABERTO);
    await escolher(usuario, BASE_A, "Balancete, 12/2025");
    await waitFor(() => expect(campo("Par 2, contábil")).toHaveAttribute("aria-invalid", "true"));
    expect(campo("Par 1, contábil")).not.toHaveAttribute("aria-invalid");
    expect(campo("Par 2, contábil")).toHaveTextContent("Histórico");
    await usuario.click(salvar());
    expect(enviados("put")).toHaveLength(0);
    expect(screen.getByText("2 pares sem coluna nestas bases")).toBeInTheDocument();
    await usuario.click(botao("Remover os 2"));
    expect(pares()).toEqual([["Data", "Entrada"]]);
    await salvou(usuario);
    expect(corpo("put")).toMatchObject({ base_contabil_id: 3, mapeamentos: [{ coluna_contabil: "data", coluna_fiscal: "entrada" }] });
});

it("novo: trocar a base refaz os achados pelo nome e guarda o que a pessoa fez", async () => {
    const { usuario } = await abrir(NOVO);
    await escolherAsBases(usuario);
    await waitFor(() => expect(pares()).toHaveLength(2));
    await usuario.click(botao("Remover o par 2"));
    await usuario.click(botao("Adicionar par"));
    await escolher(usuario, "Par 2, contábil", "Histórico");
    await escolher(usuario, "Par 2, fiscal", "CFOP");
    await escolher(usuario, BASE_B, "Livro de Entradas, 10/2025");
    await waitFor(() =>
        expect(pares()).toEqual([
            ["Data", "Data de entrada"],
            ["Histórico", "CFOP"],
        ]),
    );
    // O que ela tirou não volta.
    await escolher(usuario, BASE_B, "Livro de Entradas, 11/2025");
    await waitFor(() =>
        expect(pares()).toEqual([
            ["Nota Fiscal", "Nota"],
            ["Histórico", "CFOP"],
        ]),
    );
});

it("novo: o achado que a pessoa mudou e depois removeu não volta ao trocar a base", async () => {
    const { usuario } = await abrir(NOVO);
    await escolherAsBases(usuario);
    await waitFor(() => expect(pares()).toHaveLength(2));
    await escolher(usuario, "Par 2, fiscal", "CFOP");
    await usuario.click(botao("Remover o par 2"));
    await escolher(usuario, BASE_B, "Livro de Entradas, 10/2025");
    await waitFor(() => expect(pares()).toEqual([["Data", "Data de entrada"]]));
    await escolher(usuario, BASE_B, "Livro de Entradas, 11/2025");
    await waitFor(() => expect(pares()).toEqual([["Nota Fiscal", "Nota"]]));
});

it("par gravado sem uma das colunas fica à vista, diz por quê e só sai se for removido", async () => {
    const incompleto = { coluna_contabil: "fornecedor", coluna_fiscal: "" };
    mudarMapa({ mapeamentos: [incompleto, ...MAPA.mapeamentos, { coluna_contabil: "fornecedor", coluna_fiscal: "fornecedor" }] });
    const { usuario } = await abrir(ABERTO);
    expect(campo("Par 1, fiscal")).toHaveAccessibleDescription("Este par está sem a coluna fiscal, e não junta nada. Escolha uma ou remova o par.");
    // Quem não junta nada não toma o lugar de outro.
    expect(campo("Par 4, contábil")).not.toHaveAttribute("aria-invalid");
    await escrever(usuario, "Nome", "Outro");
    await salvou(usuario);
    expect(corpo("put").mapeamentos).toHaveLength(4);
    expect((corpo("put").mapeamentos as object[])[0]).toEqual(incompleto);
    await usuario.click(botao("Remover o par 1"));
    await salvou(usuario);
    expect(corpo("put").mapeamentos).toHaveLength(3);
});

it("a mesma contábil em dois pares é dita no segundo", async () => {
    mudarMapa({ mapeamentos: [...MAPA.mapeamentos, { coluna_contabil: "data", coluna_fiscal: "nota" }] });
    const { usuario } = await abrir(ABERTO);
    expect(campo("Par 3, contábil")).toHaveAccessibleDescription("Data já está no par 1, e só ele vale. Escolha outra ou remova o par.");
    // Já estava assim: nada se perde ao mudar outra coisa.
    await escrever(usuario, "Nome", "Outro");
    await salvou(usuario);
    expect(corpo("put").mapeamentos).toHaveLength(3);
});

it("60 colunas: fechadas, as listas não montam as opções, e escolher continua funcionando", async () => {
    const muitas = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`c${i}`, `Coluna ${i}`]));
    servidor.colunas[2] = colunas(muitas);
    servidor.colunas[6] = colunas(muitas);
    mudarMapa({ mapeamentos: Object.keys(muitas).slice(0, 15).map((c) => ({ coluna_contabil: c, coluna_fiscal: c })) });
    const { usuario } = await abrir(ABERTO);
    expect(pares()).toHaveLength(15);
    // Seriam 60 em cada uma das 30.
    expect(document.querySelectorAll("option").length).toBeLessThan(60);
    await usuario.click(campo("Par 15, fiscal"));
    await usuario.type(await screen.findByPlaceholderText("Pesquisar..."), "coluna 47");
    await usuario.click(screen.getByRole("option", { name: "Coluna 47" }));
    expect(campo("Par 15, fiscal")).toHaveTextContent("Coluna 47");
});

it("excluir diz o que acontece com as antigas sem cópia", async () => {
    mudarMapa({ usos_sem_copia: 1 });
    const { usuario } = await abrir(ABERTO);
    expect(screen.getByText("Usado em 2 conciliações. Mudanças valem a partir da próxima.")).toBeInTheDocument();
    await usuario.click(botao("Excluir"));
    expect(dialogo()).toHaveTextContent(
        "Conciliações já feitas continuam abrindo. Em 1 delas, de uma versão antiga do app, um ZIP novo vai sair sem estes pares. Se alguma ainda estiver na fila com este mapeamento, ela não vai rodar.",
    );
    expect(within(dialogo()).getByRole("button", { name: "Excluir mapeamento" })).toBeInTheDocument();
});

it("base excluída fala do mapeamento, no gênero dele", async () => {
    mudarMapa({ base_contabil_id: 99 });
    await abrir(ABERTO);
    expect(campo(BASE_A)).toHaveAccessibleDescription(/^A base deste mapeamento foi excluída\. O mapeamento continua valendo\./);
    expect(pares()[0]).toEqual(["data", "Entrada"]);
});
