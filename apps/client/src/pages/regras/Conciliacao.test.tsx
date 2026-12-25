import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
    abrir,
    base,
    campo,
    colunas,
    dialogo,
    endereco,
    enviados,
    escolher,
    escrever,
    montar,
    mudarNoServidor,
    opcoesDe,
    prepararServidor,
    recusa,
    salvar,
    segurar,
    servidor,
    situacao,
    texto,
    voltarParaAJanela,
} from "./apoio.test.util";

// São formulários inteiros, com muitas escolhas: com a máquina ocupada, passam dos 5 s de costume.
vi.setConfig({ testTimeout: 20_000 });
vi.mock("@/services/api", () => ({ API_BASE_URL: "/api", default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

// ---------------------------------------------------------------- os dados

const chave = (id: number, base_tipo: BaseType, nome: string, columns: string[]) => ({ id, base_tipo, nome, columns });
const par = (id: number, nome: string, a: string[], b: string[]) => ({
    id,
    nome,
    contabil_key_id: id * 10,
    fiscal_key_id: id * 10 + 1,
    contabil_key: chave(id * 10, "CONTABIL", `${nome} contábil`, a),
    fiscal_key: chave(id * 10 + 1, "FISCAL", `${nome} fiscal`, b),
    usos: [],
});
const NOTA_E_VALOR = par(50, "Nota e valor", ["nota", "valor"], ["nota", "valor_contabil"]);
const NOTA = par(51, "Nota", ["nota"], ["nota"]);
const DOCUMENTO = par(52, "Documento e entrada", ["documento"], ["entrada"]);

const citando = (qual: ReturnType<typeof par>, ordem: number, key_identifier = `CHAVE_${ordem}`) => ({
    id: 900 + ordem,
    key_identifier,
    keys_pair_id: qual.id,
    contabil_key_id: null,
    fiscal_key_id: null,
    ordem,
    keys_pair: qual,
    contabil_key: null,
    fiscal_key: null,
});
const REGRA = {
    id: 10,
    nome: "Razão 223 x Livro",
    base_contabil_id: 2,
    base_fiscal_id: 6,
    keys: [citando(NOTA_E_VALOR, 1), citando(NOTA, 2)] as unknown[],
    chaves_contabil: { CHAVE_1: ["nota", "valor"], CHAVE_2: ["nota"] },
    chaves_fiscal: { CHAVE_1: ["nota", "valor_contabil"], CHAVE_2: ["nota"] },
    coluna_conciliacao_contabil: "valor",
    coluna_conciliacao_fiscal: "valor_contabil",
    inverter_sinal_fiscal: false,
    limite_diferenca_imaterial: 2.5 as number | null,
    usos: 3,
    usos_sem_copia: 0,
};
const DO_RAZAO = { nota: "Nota Fiscal", documento: "Documento", valor: "Valor" };
const DO_LIVRO = { nota: "Nota Fiscal", entrada: "Entrada", valor_contabil: "Valor Contábil" };

beforeEach(() => {
    prepararServidor();
    servidor.colunas = {
        1: colunas(DO_RAZAO),
        2: colunas(DO_RAZAO),
        3: colunas({ nota: "Nº da nota", montante: "Montante" }),
        4: colunas({ entrada: "Entrada", valor_contabil: "Valor Contábil" }),
        6: colunas(DO_LIVRO),
    };
    servidor.listas["/configs/conciliacao"] = [REGRA];
    servidor.listas["/keys-pairs"] = [DOCUMENTO, NOTA, NOTA_E_VALOR];
});
afterEach(() => vi.restoreAllMocks());

const mudarRegra = (campos: object) => mudarNoServidor("/configs/conciliacao", 10, campos);
const ABERTA = "/regras/conciliacao/10";
const NOVA = "/regras/conciliacao/nova";
const BASE_A = "Base da regra, contábil";
const BASE_B = "Base da regra, fiscal";
const VALOR_A = "Valor comparado, contábil";
const VALOR_B = "Valor comparado, fiscal";
const DIFERENCA = "Diferença aceita (R$)";

const fichas = (n: number, lado: "contábil" | "fiscal") =>
    within(screen.getByRole("list", { name: `Colunas da ${n}ª chave, ${lado}` }))
        .getAllByRole("listitem")
        .map((li) => li.textContent);
const botao = (nome: string) => screen.getByRole("button", { name: nome });
const semBotao = (nome: string) => expect(screen.queryByRole("button", { name: nome })).not.toBeInTheDocument();
const chaves = () => screen.getAllByRole("combobox", { name: /^\d+ª chave$/ }).map((c) => c.textContent);
const corpo = (metodo: "put" | "post" = "put") => enviados(metodo).at(-1)!.corpo as Record<string, unknown>;
const salvou = async (usuario: ReturnType<typeof userEvent.setup>) => {
    await usuario.click(salvar());
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
};
const anuncio = () => document.querySelector("p[role=status].sr-only")!.textContent;
const SO_A_2A = "A 2ª chave só tenta o que a 1ª não casou";

// ---------------------------------------------------------------- as chaves

it("cada chave é uma linha, com o nome do par na espinha e os títulos das colunas de cada lado", async () => {
    await abrir(ABERTA);
    expect(chaves()).toEqual(["Nota e valor", "Nota"]);
    expect(fichas(1, "contábil")).toEqual(["Nota Fiscal", "Valor"]);
    expect(fichas(1, "fiscal")).toEqual(["Nota Fiscal", "Valor Contábil"]);
    expect(fichas(2, "fiscal")).toEqual(["Nota Fiscal"]);
    expect(screen.getByText(SO_A_2A)).toBeInTheDocument();
    expect(situacao()).toBe("Tudo salvo");
});

it("subir a 2ª chave troca a ordem no envio, leva o foco junto e diz o lugar novo", async () => {
    const { usuario } = await abrir(ABERTA);
    semBotao("Subir a 1ª chave");
    semBotao("Descer a 2ª chave");
    botao("Subir a 2ª chave").focus();
    await usuario.keyboard("{Enter}");
    expect(chaves()).toEqual(["Nota", "Nota e valor"]);
    // No alto não há mais para onde subir: o foco fica na mesma chave.
    expect(botao("Descer a 1ª chave")).toHaveFocus();
    expect(screen.getByText("Nota agora é a 1ª chave")).toHaveAttribute("role", "status");
    await salvou(usuario);
    expect(corpo()).toEqual({
        nome: "Razão 223 x Livro",
        base_contabil_id: 2,
        base_fiscal_id: 6,
        keys: [
            { key_identifier: "CHAVE_1", keys_pair_id: 51, ordem: 1 },
            { key_identifier: "CHAVE_2", keys_pair_id: 50, ordem: 2 },
        ],
        coluna_conciliacao_contabil: "valor",
        coluna_conciliacao_fiscal: "valor_contabil",
        inverter_sinal_fiscal: false,
        limite_diferenca_imaterial: 2.5,
    });
});

const outroNome = (id: number, lado: "a" | "b", coluna: string, titulo: string): OutroNome => ({ id, lado, coluna, titulo, vistoEm: "Razão, 02/2030", tambemEm: [] });

it("os outros nomes dos dois valores ficam sob cada um, e não sob a chave cadastrada com a mesma coluna", async () => {
    mudarRegra({ inverter_sinal_fiscal: true, outrosNomes: [outroNome(1, "a", "valor", "Total"), outroNome(2, "b", "valor_contabil", "Total da nota")] });
    const { usuario } = await abrir(ABERTA);
    expect(screen.getAllByText(/^Também aceita/)).toHaveLength(2);
    expect(campo(VALOR_A)).toHaveAccessibleDescription(/Também aceita Total, como em Razão, 02\/2030\./);
    expect(campo(VALOR_B)).toHaveAccessibleDescription(/Também aceita Total da nota,/);
    await usuario.click(botao("Remover Total da nota de Valor Contábil"));
    await waitFor(() => expect(screen.getAllByText(/^Também aceita/)).toHaveLength(1));
    expect(campo(VALOR_B)).toHaveFocus();
});

it("a coluna de chave que é só da regra, sem chave cadastrada, também mostra os nomes dela", async () => {
    mudarRegra({ keys: [], outrosNomes: [outroNome(1, "a", "nota", "Nº da nota")] });
    const { usuario } = await abrir(ABERTA);
    const dela = within(screen.getByRole("list", { name: "Colunas da 1ª chave, contábil" }));
    expect(dela.getByText("Também aceita Nº da nota, como em Razão, 02/2030.")).toBeInTheDocument();
    await usuario.click(dela.getByRole("button", { name: "Remover Nº da nota de Nota Fiscal" }));
    await waitFor(() => expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument());
    expect(screen.getByRole("combobox", { name: "1ª chave" })).toHaveFocus();
});

it("sem nenhuma chave para escolher, o foco vai à Base da regra do lado do nome removido", async () => {
    servidor.listas["/keys-pairs"] = [];
    mudarRegra({ keys: [], outrosNomes: [outroNome(1, "b", "valor_contabil", "Total")] });
    const { usuario } = await abrir(ABERTA);
    const dela = within(screen.getByRole("list", { name: "Colunas da 1ª chave, fiscal" }));
    expect(screen.getByRole("combobox", { name: "1ª chave" })).toBeDisabled();
    await usuario.click(dela.getByRole("button", { name: "Remover Total de Valor Contábil" }));
    await waitFor(() => expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument());
    expect(campo(BASE_B)).toHaveFocus();
});

it("chave antiga sem colunas fiscais: valem as da contábil, e os nomes delas aparecem no lado fiscal", async () => {
    mudarRegra({ keys: [], chaves_fiscal: { CHAVE_1: [] }, outrosNomes: [outroNome(1, "b", "nota", "NF")] });
    const { usuario } = await abrir(ABERTA);
    const fiscal = within(screen.getByRole("list", { name: "Colunas da 1ª chave, fiscal" }));
    expect(fiscal.getByText("Também aceita NF, como em Razão, 02/2030.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Colunas da 1ª chave, contábil" })).queryByText(/^Também aceita/)).not.toBeInTheDocument();
    await usuario.click(fiscal.getByRole("button", { name: "Remover NF de Nota Fiscal" }));
    await waitFor(() => expect(screen.queryByText(/^Também aceita/)).not.toBeInTheDocument());
    expect(screen.getByRole("combobox", { name: "1ª chave" })).toHaveFocus();
});

it("subir e descer de volta não é mudança", async () => {
    const { usuario } = await abrir(ABERTA);
    await usuario.click(botao("Descer a 1ª chave"));
    expect(situacao()).toBe("Mudanças não salvas");
    expect(botao("Subir a 2ª chave")).toHaveFocus();
    await usuario.click(botao("Subir a 2ª chave"));
    expect(situacao()).toBe("Tudo salvo");
});

it("escolher o par mostra antes as colunas dos dois lados, e troca as fichas", async () => {
    const { usuario } = await abrir(ABERTA);
    await usuario.click(campo("2ª chave"));
    const opcao = await screen.findByRole("option", { name: "Documento e entrada" });
    expect(opcao).toHaveAccessibleDescription("Contábil: Documento Fiscal: Entrada");
    await usuario.click(opcao);
    expect(chaves()).toEqual(["Nota e valor", "Documento e entrada"]);
    expect(fichas(2, "contábil")).toEqual(["Documento"]);
    await salvou(usuario);
    expect(corpo().keys).toEqual([
        { key_identifier: "CHAVE_1", keys_pair_id: 50, ordem: 1 },
        { key_identifier: "CHAVE_2", keys_pair_id: 52, ordem: 2 },
    ]);
});

it("com muitos pares, a escolha tem busca pelo nome", async () => {
    servidor.listas["/keys-pairs"].push(...Array.from({ length: 12 }, (_, i) => par(100 + i, `Série ${i}`, ["nota"], ["nota"])));
    const { usuario } = await abrir(ABERTA);
    await usuario.click(campo("2ª chave"));
    await usuario.type(await screen.findByPlaceholderText("Pesquisar..."), "serie 11");
    await usuario.click(screen.getByRole("option", { name: "Série 11" }));
    expect(chaves()[1]).toBe("Série 11");
});

it("adicionar põe o foco na chave nova; remover leva o foco à vizinha; a única não se remove", async () => {
    const { usuario } = await abrir(ABERTA);
    await usuario.click(botao("Adicionar chave"));
    expect(campo("3ª chave")).toHaveFocus();
    expect(campo("3ª chave")).toHaveTextContent("Escolher chave");
    await usuario.click(salvar());
    expect(campo("3ª chave")).toHaveAccessibleDescription("Escolha a chave.");
    expect(campo("3ª chave")).toHaveFocus();
    expect(enviados("put")).toHaveLength(0);

    await usuario.click(botao("Remover a 3ª chave"));
    expect(campo("2ª chave")).toHaveFocus();
    await usuario.click(botao("Remover a 1ª chave"));
    expect(chaves()).toEqual(["Nota"]);
    expect(anuncio()).toBe("A 1ª chave, Nota e valor, saiu da regra. Ficou 1.");
    for (const acao of ["Subir", "Descer", "Remover"]) semBotao(`${acao} a 1ª chave`);
    expect(screen.queryByText(SO_A_2A)).not.toBeInTheDocument();
    await salvou(usuario);
    expect(corpo().keys).toEqual([{ key_identifier: "CHAVE_1", keys_pair_id: 51, ordem: 1 }]);
});

it.each([1, 2])("o mesmo par duas vezes é dito no campo, qualquer que seja a mexida (a %dª)", async (mexida) => {
    const { usuario } = await abrir(ABERTA);
    await escolher(usuario, `${mexida}ª chave`, mexida === 1 ? "Nota" : "Nota e valor");
    expect(campo("2ª chave")).toHaveAccessibleDescription(`${mexida === 1 ? "Nota" : "Nota e valor"} já é a 1ª chave desta regra. Escolha outra.`);
    await usuario.click(salvar());
    expect(enviados("put")).toHaveLength(0);
    expect(campo("2ª chave")).toHaveFocus();
});

it("12 chaves: cada uma tem o seu nome para quem não vê", async () => {
    const pares = Array.from({ length: 12 }, (_, i) => par(100 + i, `Chave ${i + 1}`, ["nota"], ["nota"]));
    servidor.listas["/keys-pairs"] = pares;
    mudarRegra({ keys: pares.map((p, i) => citando(p, i + 1)) });
    const { usuario } = await abrir(ABERTA);
    await usuario.click(botao("Subir a 12ª chave"));
    expect(botao("Subir a 11ª chave")).toHaveFocus();
    expect(chaves().slice(-2)).toEqual(["Chave 12", "Chave 11"]);
});

// ---------------------------------------------------------------- chaves antigas

const SEPARADA = {
    ...citando(NOTA, 2),
    keys_pair_id: null,
    keys_pair: null,
    contabil_key_id: 7,
    fiscal_key_id: 8,
    contabil_key: chave(7, "CONTABIL", "Documento do razão", ["documento"]),
    fiscal_key: chave(8, "FISCAL", "Entrada do livro", ["entrada"]),
};

it("chaves separadas: mostra as colunas e sai como entrou, até a pessoa escolher um par", async () => {
    mudarRegra({ keys: [citando(NOTA, 1), SEPARADA] });
    const { usuario } = await abrir(ABERTA);
    expect(campo("2ª chave")).toHaveTextContent("Documento do razão e Entrada do livro");
    expect(campo("2ª chave")).not.toHaveAttribute("aria-invalid");
    expect(fichas(2, "contábil")).toEqual(["Documento"]);
    expect(fichas(2, "fiscal")).toEqual(["Entrada"]);
    expect(await opcoesDe(usuario, "2ª chave")).toHaveLength(3);
    await usuario.click(botao("Subir a 2ª chave"));
    await salvou(usuario);
    expect(corpo().keys).toEqual([
        { key_identifier: "CHAVE_1", contabil_key_id: 7, fiscal_key_id: 8, ordem: 1 },
        { key_identifier: "CHAVE_2", keys_pair_id: 51, ordem: 2 },
    ]);

    await escolher(usuario, "1ª chave", "Documento e entrada");
    await salvou(usuario);
    expect((corpo().keys as unknown[])[0]).toEqual({ key_identifier: "CHAVE_1", keys_pair_id: 52, ordem: 1 });
});

it("chave excluída diz isso com as colunas gravadas, e não impede de mudar outra coisa", async () => {
    mudarRegra({ keys: [citando(NOTA_E_VALOR, 1), { ...citando(NOTA, 2), keys_pair_id: 99, keys_pair: null }] });
    const { usuario } = await abrir(ABERTA);
    expect(campo("2ª chave")).toHaveTextContent("Chave excluída");
    expect(campo("2ª chave")).toHaveAccessibleDescription(
        "Esta chave foi excluída. A regra continua valendo com as colunas que ela tinha. Para trocar, escolha outra.",
    );
    expect(fichas(2, "contábil")).toEqual(["Nota Fiscal"]);
    await escrever(usuario, "Nome", "Outro nome");
    await salvou(usuario);
    expect(corpo()).toMatchObject({ nome: "Outro nome", keys: [{ keys_pair_id: 50 }, { keys_pair_id: 99 }] });
});

it("chave excluída de que não restou coluna diz que a conciliação não roda", async () => {
    mudarRegra({
        keys: [{ ...citando(NOTA, 1), keys_pair_id: 99, keys_pair: null }],
        chaves_contabil: { CHAVE_1: [] },
        chaves_fiscal: { CHAVE_1: [] },
    });
    await abrir(ABERTA);
    expect(campo("1ª chave")).toHaveAccessibleDescription(
        "Esta chave foi excluída e não deixou colunas dos dois lados. Sem elas a conciliação não roda. Escolha outra.",
    );
});

it("regra de antes das chaves cadastradas: mostra as colunas e pede uma chave para poder salvar", async () => {
    mudarRegra({ keys: [] });
    const { usuario } = await abrir(ABERTA);
    expect(chaves()).toEqual(["Chave antiga", "Chave antiga"]);
    expect(fichas(1, "fiscal")).toEqual(["Nota Fiscal", "Valor Contábil"]);
    await escrever(usuario, "Nome", "Outro nome");
    await usuario.click(salvar());
    // O backend não grava uma chave sem cadastro.
    expect(enviados("put")).toHaveLength(0);
    expect(campo("1ª chave")).toHaveFocus();
    expect(campo("1ª chave")).toHaveAccessibleDescription(/^Esta chave não está cadastrada\. Para salvar a regra, escolha uma da lista\./);
    await escolher(usuario, "1ª chave", "Nota e valor");
    await escolher(usuario, "2ª chave", "Nota");
    await salvou(usuario);
});

it("par com números de colunas diferentes diz que quase nunca casa, e não impede", async () => {
    const torto = par(53, "Torta", ["nota", "valor"], ["nota"]);
    servidor.listas["/keys-pairs"].push(torto);
    mudarRegra({ keys: [citando(torto, 1)] });
    const { usuario } = await abrir(ABERTA);
    expect(campo("1ª chave")).toHaveAccessibleDescription("São 2 colunas na contábil e 1 na fiscal. Assim, ela quase nunca casa.");
    expect(campo("1ª chave")).not.toHaveAttribute("aria-invalid");
    await escrever(usuario, DIFERENCA, "3");
    await salvou(usuario);
});

// ---------------------------------------------------------------- colunas que a base não tem

it("coluna da chave e do valor que a base escolhida não tem aparece como erro, sem apagar a escolha", async () => {
    const { usuario } = await abrir(ABERTA);
    await escolher(usuario, BASE_A, "Balancete, 12/2025");
    await waitFor(() =>
        expect(campo("1ª chave")).toHaveAccessibleDescription("A base contábil não tem a coluna Valor. Escolha outra chave ou outra base."),
    );
    // A nota existe na outra base, com outro título.
    expect(fichas(1, "contábil")).toEqual(["Nº da nota", "Valor"]);
    expect(campo("2ª chave")).not.toHaveAttribute("aria-invalid");
    expect(campo(VALOR_A)).toHaveTextContent("Valor");
    expect(campo(VALOR_A)).toHaveAccessibleDescription("Esta base não tem a coluna Valor. Escolha outra.");
    await usuario.click(salvar());
    expect(enviados("put")).toHaveLength(0);
    expect(campo("1ª chave")).toHaveFocus();
});

it("as duas colunas que faltam nos dois lados são ditas, cada uma no seu", async () => {
    mudarRegra({ base_contabil_id: 3, base_fiscal_id: 4 });
    const { usuario } = await abrir(ABERTA);
    expect(campo("1ª chave")).toHaveAccessibleDescription(
        "A base contábil não tem a coluna valor. Escolha outra chave ou outra base. A base fiscal não tem a coluna nota. Escolha outra chave ou outra base.",
    );
    // Já estava assim: não impede.
    await escrever(usuario, "Nome", "Outro nome");
    await salvou(usuario);
});

it.each(["abs_valor", "inverter_a_valor"])("%s, que o app cria ao conciliar, não é coluna que falta", async (coluna) => {
    const comDerivada = par(54, "Pelo valor", [coluna], ["valor_contabil"]);
    servidor.listas["/keys-pairs"].push(comDerivada);
    mudarRegra({ keys: [citando(comDerivada, 1)] });
    await abrir(ABERTA);
    expect(campo("1ª chave")).not.toHaveAttribute("aria-invalid");
});

it("trocar a base antes de as colunas da primeira chegarem não mostra o nome interno", async () => {
    const soltar = segurar(({ url }) => url === "/bases/2/columns");
    const { usuario } = montar(ABERTA);
    await screen.findByRole("button", { name: "Salvar" }, { timeout: 5_000 });
    await waitFor(() => expect(campo(BASE_A)).toHaveTextContent("Razão 223, 11/2025"));
    await escolher(usuario, BASE_A, "Balancete, 12/2025");
    await waitFor(() => expect(campo(VALOR_A)).toHaveAttribute("aria-invalid", "true"));
    expect(campo(VALOR_A)).toHaveTextContent("Carregando");
    expect(campo(VALOR_A)).toHaveAccessibleDescription("Esta base não tem a coluna que a regra usa. Escolha outra.");
    await soltar();
    await waitFor(() => expect(campo(VALOR_A)).toHaveTextContent("Valor"));
    expect(campo(VALOR_A)).toHaveAccessibleDescription("Esta base não tem a coluna Valor. Escolha outra.");
});

it("nem quando as da primeira falharam", async () => {
    servidor.antes = ({ url }) => {
        if (url === "/bases/2/columns") throw recusa(500, "banco ocupado");
    };
    const { usuario } = await abrir(ABERTA);
    await escolher(usuario, BASE_A, "Balancete, 12/2025");
    await waitFor(() => expect(campo(VALOR_A)).toHaveAttribute("aria-invalid", "true"));
    expect(campo(VALOR_A)).toHaveTextContent("Não carregou");
    expect(campo(VALOR_A)).toHaveAccessibleDescription("Esta base não tem a coluna que a regra usa. Escolha outra.");
    expect(document.body.textContent).not.toMatch(/coluna valor\b/);
});

it("na escolha da chave, coluna que não chegou, não carregou ou não tem base diz isso, e não o nome interno", async () => {
    const descricaoDaNota = async (usuario: ReturnType<typeof userEvent.setup>) => {
        await usuario.click(campo("1ª chave"));
        const descricao = (await screen.findByRole("option", { name: "Nota" })).getAttribute("aria-describedby")!;
        const textoDela = document.getElementById(descricao)!.textContent;
        await usuario.keyboard("{Escape}");
        return textoDela;
    };
    const { usuario } = await abrir(NOVA);
    expect(await descricaoDaNota(usuario)).toBe("Contábil: Escolha a base antes Fiscal: Escolha a base antes");
    await escolher(usuario, "1ª chave", "Nota e valor");
    expect(screen.getAllByText("Escolha a base antes").length).toBeGreaterThanOrEqual(4); // as duas do valor e as duas da chave

    const soltar = segurar(({ url }) => url === "/bases/2/columns");
    await escolher(usuario, BASE_A, "Razão 223, 11/2025");
    expect(await descricaoDaNota(usuario)).toBe("Contábil: Carregando Fiscal: Escolha a base antes");
    await soltar();
    servidor.antes = ({ url }) => {
        if (url === "/bases/6/columns") throw recusa(500, "banco ocupado");
    };
    await escolher(usuario, BASE_B, "Livro de Entradas, 11/2025");
    await waitFor(() => expect(fichas(1, "contábil")).toEqual(["Nota Fiscal", "Valor"]));
    await screen.findByText(/Não foi possível carregar as colunas/, {}, { timeout: 5_000 });
    expect(await descricaoDaNota(usuario)).toBe("Contábil: Nota Fiscal Fiscal: Não carregou");
}, 15_000);

it("o que se anuncia diz a posição, não se repete e não fica depois de outra ação", async () => {
    const { usuario } = await abrir(ABERTA);
    for (let i = 0; i < 3; i++) await usuario.click(botao("Adicionar chave"));
    await usuario.click(botao("Remover a 3ª chave"));
    expect(anuncio()).toBe("A 3ª chave saiu da regra. Ficaram 4.");
    await usuario.click(botao("Remover a 3ª chave"));
    expect(anuncio()).toBe("A 3ª chave saiu da regra. Ficaram 3.");
    await usuario.click(botao("Subir a 3ª chave"));
    expect(anuncio()).toBe("A 3ª chave agora é a 2ª chave");
    await escolher(usuario, "2ª chave", "Documento e entrada");
    expect(anuncio()).toBe("");
    await usuario.click(botao("Subir a 2ª chave"));
    expect(anuncio()).toBe("Documento e entrada agora é a 1ª chave");
    await escrever(usuario, "Nome", "Outro");
    expect(anuncio()).toBe("");
});

// ---------------------------------------------------------------- bases

it("só entram as bases lidas de cada lado; a do outro lado, gravada, abre e diz o que há", async () => {
    servidor.bases.push(base(7, "CONTABIL", "Nunca lida", "01/2026", { tabela_sqlite: null }));
    mudarRegra({ base_contabil_id: 4 });
    const { usuario } = await abrir(ABERTA);
    expect(await opcoesDe(usuario, BASE_A)).toEqual(["Balancete, 12/2025", "Razão 223, 11/2025", "Razão 223, 10/2025"]);
    expect(await opcoesDe(usuario, BASE_B)).toEqual(["Livro de Entradas, 11/2025", "Livro de Entradas, 10/2025"]);
    expect(campo(BASE_A)).toHaveAccessibleDescription("Esta base é fiscal, e deste lado entra uma contábil. Escolha outra.");
    expect(screen.getByText("de onde vêm as colunas")).toBeInTheDocument();
});

it("base excluída: a regra abre, diz isso e ainda muda de nome", async () => {
    mudarRegra({ base_fiscal_id: 99 });
    const { usuario } = await abrir(ABERTA);
    expect(campo(BASE_B)).toHaveAccessibleDescription(/^A base desta regra foi excluída\. A regra continua valendo\./);
    await escrever(usuario, "Nome", "Outro nome");
    await salvou(usuario);
    expect(corpo()).toMatchObject({ base_fiscal_id: 99 });
});

// ---------------------------------------------------------------- valor e diferença

it("regra nova começa com 1,00 e com uma chave a escolher, e manda os campos de sempre", async () => {
    const { usuario } = await abrir(NOVA);
    expect(texto(DIFERENCA)).toHaveValue("1,00");
    expect(campo("1ª chave")).toHaveTextContent("Escolher chave");
    await escrever(usuario, "Nome", "Razão x Livro");
    await escolher(usuario, BASE_A, "Razão 223, 11/2025");
    await escolher(usuario, BASE_B, "Livro de Entradas, 11/2025");
    await escolher(usuario, "1ª chave", "Nota");
    await escolher(usuario, VALOR_A, "Valor");
    await escolher(usuario, VALOR_B, "Valor Contábil");
    await usuario.click(salvar());
    await waitFor(() => expect(endereco()).toMatch(/^\/regras\/conciliacao\/10\d$/));
    expect(enviados("post")).toEqual([
        {
            metodo: "post",
            url: "/configs/conciliacao",
            corpo: {
                nome: "Razão x Livro",
                base_contabil_id: 2,
                base_fiscal_id: 6,
                keys: [{ key_identifier: "CHAVE_1", keys_pair_id: 51, ordem: 1 }],
                coluna_conciliacao_contabil: "valor",
                coluna_conciliacao_fiscal: "valor_contabil",
                inverter_sinal_fiscal: false,
                limite_diferenca_imaterial: 1,
            },
        },
    ]);
});

it("sem preencher, cada campo diz o que falta, e o foco vai ao primeiro", async () => {
    const { usuario } = await abrir(NOVA);
    await usuario.click(salvar());
    expect(texto("Nome")).toHaveFocus();
    expect(campo(BASE_A)).toHaveAccessibleDescription("Escolha a base.");
    expect(campo(BASE_B)).toHaveAccessibleDescription("Escolha a base.");
    expect(campo("1ª chave")).toHaveAccessibleDescription("Escolha a chave.");
    expect(enviados("post")).toHaveLength(0);
});

it("a diferença se digita como aqui, ganha duas casas ao sair do campo, e 2,50 vai como 2.5", async () => {
    mudarRegra({ limite_diferenca_imaterial: 1 });
    const { usuario } = await abrir(ABERTA);
    await escrever(usuario, DIFERENCA, "2,5");
    await usuario.tab();
    expect(texto(DIFERENCA)).toHaveValue("2,50");
    await salvou(usuario);
    expect(corpo().limite_diferenca_imaterial).toBe(2.5);
});

it("negativo e texto são recusados com o motivo; zero diz que nenhuma diferença é aceita", async () => {
    const { usuario } = await abrir(ABERTA);
    await escrever(usuario, DIFERENCA, "-1");
    await usuario.tab();
    expect(texto(DIFERENCA)).toHaveAccessibleDescription(/A diferença aceita não pode ser negativa\./);
    expect(texto(DIFERENCA)).toHaveValue("-1");
    await escrever(usuario, DIFERENCA, "um real");
    await usuario.click(salvar());
    expect(texto(DIFERENCA)).toHaveAccessibleDescription(/Digite um valor em reais, como 1,00\./);
    expect(texto(DIFERENCA)).toHaveFocus();
    expect(enviados("put")).toHaveLength(0);

    await escrever(usuario, DIFERENCA, "0");
    expect(texto(DIFERENCA)).toHaveAccessibleDescription("Nenhuma diferença é aceita");
    await escrever(usuario, DIFERENCA, "1");
    expect(texto(DIFERENCA)).toHaveAccessibleDescription("Até este valor sai como Diferença Imaterial");
});

it("regra antiga sem diferença gravada mostra zero e continua sem", async () => {
    mudarRegra({ limite_diferenca_imaterial: null });
    const { usuario } = await abrir(ABERTA);
    expect(texto(DIFERENCA)).toHaveValue("0,00");
    await escrever(usuario, "Nome", "Outro nome");
    await salvou(usuario);
    expect(corpo().limite_diferenca_imaterial).toBeNull();
});

it("inverter o sinal diz o efeito, e com a coluna Inverter diz que ele troca duas vezes", async () => {
    servidor.colunas[6] = [...colunas(DO_LIVRO), { col_index: 9, sqlite_name: "inverter_valor_contabil", excel_name: "Inverter", derivada: "INVERTER" }];
    const { usuario } = await abrir(ABERTA);
    const inverter = screen.getByRole("checkbox", { name: "Inverter o sinal" });
    expect(inverter).toHaveAccessibleDescription("quando a fiscal traz os valores com o sinal contrário ao da contábil");
    await usuario.click(inverter);
    expect(campo(VALOR_B)).not.toHaveAccessibleDescription();
    await escolher(usuario, VALOR_B, "Inverter");
    expect(campo(VALOR_B)).toHaveAccessibleDescription(
        "Esta coluna já vem com o sinal trocado. Com Inverter o sinal ligado, ele troca duas vezes. Desligue ou escolha a coluna original.",
    );
    await salvou(usuario);
    expect(corpo()).toMatchObject({ inverter_sinal_fiscal: true, coluna_conciliacao_fiscal: "inverter_valor_contabil" });
    await usuario.click(inverter);
    expect(campo(VALOR_B)).not.toHaveAccessibleDescription();
});

// ---------------------------------------------------------------- uso, exclusão e estados

it.each([
    [0, 0, "Nenhuma conciliação usou esta regra."],
    [3, 0, "Conciliações já feitas não mudam. Se alguma ainda estiver na fila com esta regra, ela não vai rodar."],
    [
        3,
        2,
        "Conciliações já feitas continuam abrindo. Em 2 delas, de uma versão antiga do app, não vai mais dar para gerar o ZIP. Se alguma ainda estiver na fila com esta regra, ela não vai rodar.",
    ],
])("excluir com %d conciliações, %d sem cópia, diz a verdade", async (usos, usos_sem_copia, dito) => {
    mudarRegra({ usos, usos_sem_copia });
    const { usuario } = await abrir(ABERTA);
    await usuario.click(botao("Excluir"));
    expect(dialogo()).toHaveTextContent(dito);
});

it("se as chaves não carregam, a linha mostra as da regra e o app tenta de novo", async () => {
    let falhar = true;
    servidor.antes = ({ url }) => {
        if (falhar && url === "/keys-pairs") throw recusa(500, "banco ocupado");
    };
    const { usuario } = await abrir(ABERTA);
    expect(chaves()).toEqual(["Nota e valor", "Nota"]);
    expect(fichas(1, "contábil")).toEqual(["Nota Fiscal", "Valor"]);
    const recado = screen.getByText(/^Não foi possível carregar as chaves: banco ocupado/);
    falhar = false;
    await usuario.click(within(recado.closest("p")!.parentElement!).getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(recado).not.toBeInTheDocument());
    expect(await opcoesDe(usuario, "1ª chave")).toHaveLength(3);
});

it("sem nenhuma chave cadastrada, leva a criar a primeira", async () => {
    servidor.listas["/keys-pairs"] = [];
    servidor.listas["/keys"] = [];
    await abrir(NOVA);
    expect(screen.getByText(/Ainda não há chaves cadastradas\./)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Regra aberta" })).getByRole("link", { name: "Criar chave" })).toHaveAttribute("href", "/regras/chaves/nova");
});

it("chave de um lado só não se oferece: a regra precisa dos dois", async () => {
    servidor.listas["/keys"] = [chave(99, "CONTABIL", "Só da contábil", ["nota"])];
    const { usuario } = await abrir(ABERTA);
    expect(await opcoesDe(usuario, "1ª chave")).toHaveLength(3);
});

it("par excluído em outra janela: o app recusa, a tela diz, e a linha passa a dizer também", async () => {
    const { usuario } = await abrir(ABERTA);
    await escolher(usuario, "2ª chave", "Documento e entrada");
    servidor.listas["/keys-pairs"] = [NOTA, NOTA_E_VALOR];
    servidor.antes = ({ metodo }) => {
        if (metodo === "put") throw recusa(400, "Uma das chaves escolhidas não existe mais.");
    };
    await usuario.click(salvar());
    expect(await screen.findByText(/^Não foi possível salvar: Uma das chaves escolhidas não existe mais/)).toBeInTheDocument();
    await waitFor(() => expect(campo("2ª chave")).toHaveTextContent("Chave excluída"));
});

it("a ordem mudada em outra janela, com algo digitado aqui, é dita e nada se perde", async () => {
    const { usuario, cache } = await abrir(ABERTA);
    await escrever(usuario, "Nome", "Meu nome");
    mudarRegra({ keys: [citando(NOTA, 1), citando(NOTA_E_VALOR, 2)] });
    await voltarParaAJanela(cache);
    expect(await screen.findByText(/^Esta regra foi mudada em outra janela/)).toBeInTheDocument();
    expect(chaves()).toEqual(["Nota e valor", "Nota"]);
    await usuario.click(botao("Descartar minhas mudanças"));
    expect(chaves()).toEqual(["Nota", "Nota e valor"]);
    expect(texto("Nome")).toHaveValue("Razão 223 x Livro");
});

it("salvar não tira o foco de quem está numa linha", async () => {
    const { usuario } = await abrir(ABERTA);
    await usuario.click(botao("Subir a 2ª chave"));
    const soltar = segurar(({ metodo }) => metodo === "put");
    await usuario.click(salvar());
    act(() => botao("Descer a 1ª chave").focus());
    await soltar();
    await waitFor(() => expect(situacao()).toBe("Tudo salvo"));
    expect(botao("Descer a 1ª chave")).toHaveFocus();
});
