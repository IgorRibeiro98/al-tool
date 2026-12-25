import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { createRun, startRun } from "@/services/atribuicaoService";
import { fetchBasePreview, fetchBases, getBaseColumns } from "@/services/baseService";
import { fetchKeysPairs } from "@/services/keysPairsService";
import { fetchLicenseStatus } from "@/services/licenseService";
import NovaAtribuicao from "./NovaAtribuicao";

vi.mock("@/services/atribuicaoService", async (original) => ({ ...(await original<object>()), createRun: vi.fn(), startRun: vi.fn() }));
vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/keysPairsService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");

const base = (id: number, tipo: BaseType, nome: string, periodo: string, campos: Partial<Base> = {}): Base => {
    const [mes, ano] = periodo.split("/");
    return { id, tipo, nome, periodo, periodoChave: `${ano}-${mes}`, tabela_sqlite: `base_${id}`, rowCount: 1034, versao: 1, ...campos };
};
const RAZAO_10 = base(1, "CONTABIL", "Razão 223", "10/2025");
const RAZAO_11 = base(2, "CONTABIL", "Razão 223", "11/2025");
const LIVRO_10 = base(4, "FISCAL", "Livro de Entradas", "10/2025");
const LIVRO_11 = base(5, "FISCAL", "Livro de Entradas", "11/2025");

/** "Situação" → `situa__o`, como o app a guarda. */
const interno = (titulo: string) => titulo.toLowerCase().replace(/[^a-z0-9]/g, "_");
const coluna = (titulo: string, i: number, campos: Partial<BaseColumn> = {}): BaseColumn => ({ id: i, col_index: i, letra: String.fromCharCode(65 + i), excel_name: titulo, sqlite_name: interno(titulo), ...campos });
const colunas = (...titulos: string[]) => titulos.map((t, i) => coluna(t, i));
const DO_RAZAO = colunas("Nota", "Valor", "CFOP");
const DO_LIVRO = colunas("Nota", "Valor", "CFOP", "Situação", "Emissão");

const chave = (id: number, nome: string, a: string[], b: string[]) => ({
    id, nome, contabil_key: { id: id * 10, columns: a, base_tipo: "CONTABIL" }, fiscal_key: { id: id * 10 + 1, columns: b, base_tipo: "FISCAL" },
});
const NOTA_E_VALOR = chave(1, "Nota e valor", ["nota", "valor"], ["nota", "valor"]);
const NOTA = chave(2, "Nota", ["nota"], ["nota"]);
const DOCUMENTO = chave(3, "Documento", ["documento"], ["nota"]);

/** `foraDaLista`: as que a tabela tem e a lista de colunas da base não. */
let servidor: { bases: Base[]; colunas: Record<number, BaseColumn[]>; foraDaLista: Record<number, string[]>; valor: Record<number, string>; chaves: unknown[] };
const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, error?: string, dados: object = {}) => Object.assign(new Error("recusado"), { response: { status, data: { error, ...dados } } });
/** A pessoa volta para esta janela. */
const voltarAJanela = () => act(() => void window.dispatchEvent(new Event("visibilitychange")));

beforeEach(() => {
    vi.resetAllMocks();
    servidor = {
        bases: [RAZAO_10, LIVRO_10, RAZAO_11, LIVRO_11],
        colunas: { 1: DO_RAZAO, 2: DO_RAZAO, 4: DO_LIVRO, 5: DO_LIVRO },
        foraDaLista: {},
        valor: {},
        chaves: [NOTA_E_VALOR],
    };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases }));
    vi.mocked(fetchBasePreview).mockImplementation(async (id) => {
        const dela = servidor.colunas[id];
        return resposta({ versao: 1, coluna_valor: servidor.valor[id] ?? null, linhas: 1, colunas: dela, columns: [...dela.map((c) => c.sqlite_name), ...(servidor.foraDaLista[id] ?? [])], rows: [], numeros: {} });
    });
    vi.mocked(getBaseColumns).mockImplementation(async (id) => resposta({ data: servidor.colunas[id] }));
    vi.mocked(fetchKeysPairs).mockImplementation(async () => resposta({ data: servidor.chaves }));
    vi.mocked(createRun).mockResolvedValue(resposta({ id: 9 }));
    vi.mocked(startRun).mockResolvedValue(resposta({}));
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

function montar(anterior: { pathname: string; search?: string } = { pathname: "/bases" }, state: unknown = null) {
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } })}>
            <MemoryRouter initialEntries={[anterior, { pathname: "/atribuicoes/new", state }]}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="atribuicoes/new" element={<NovaAtribuicao />} />
                        <Route path="*" element={<Link to="/atribuicoes/new">De novo</Link>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return userEvent.setup();
}
type Usuario = ReturnType<typeof userEvent.setup>;
async function abrir(...onde: Parameters<typeof montar>) {
    const usuario = montar(...onde);
    await screen.findByRole("button", { name: "Copiar colunas" });
    return usuario;
}

const contabil = () => screen.getByRole("group", { name: "Contábil" });
const fiscal = () => screen.getByRole("group", { name: "Fiscal" });
const espinha = () => screen.getByRole("group", { name: "Cópia" });
const campo = (nome: string) => screen.getByRole("combobox", { name: nome });
const opcoes = async (usuario: Usuario, nome: string) => {
    await usuario.click(campo(nome));
    return screen.getAllByRole("option");
};
const escolher = async (usuario: Usuario, nome: string, opcao: string) => {
    await opcoes(usuario, nome);
    await usuario.click(screen.getByRole("option", { name: opcao }));
};
const caixa = (nome: string) => screen.getByRole("checkbox", { name: nome });
const marcar = async (usuario: Usuario, ...nomes: string[]) => {
    for (const nome of nomes) await usuario.click(await screen.findByRole("checkbox", { name: nome }));
};
const frase = () => within(screen.getByRole("contentinfo")).getByRole("status").textContent;
const copiar = () => screen.getByRole("button", { name: "Copiar colunas" });
const inverter = () => screen.getByRole("button", { name: /^Da .+ para a .+/ });
const lista = () => within(espinha()).queryAllByRole("listitem").filter((i) => i.hasAttribute("data-chave")).map((i) => within(i).getByRole("heading").textContent);
const pedido = () => vi.mocked(createRun).mock.calls[0][0];

/** Tudo escolhido, da fiscal para a contábil, com CFOP e Situação. */
async function preenchida() {
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await marcar(usuario, "CFOP", "Situação");
    await waitFor(() => expect(lista()).toEqual(["1ª Nota e valor"]));
    return usuario;
}

// ---------------------------------------------------------------- de saída

it("de saída, copia da fiscal para a contábil, troca o que existe e grava na base", async () => {
    await abrir();
    expect(inverter()).toHaveAccessibleName(/^Da fiscal para a contábil/);
    expect(within(espinha()).getByRole("radio", { name: "Trocar pelo da origem" })).toBeChecked();
    expect(within(contabil()).getByRole("checkbox", { name: "Gravar também na base" })).toBeChecked();
    expect(within(contabil()).getByText("Recebe as colunas")).toBeVisible();
    expect(within(fiscal()).getByText("De onde vêm as colunas")).toBeVisible();
    expect(frase()).toBe("Falta escolher as bases, a chave e as colunas.");
});

it("um clique cria e inicia, com o que a tela diz, e o resultado abre no lugar dela", async () => {
    const usuario = await preenchida();
    await usuario.type(screen.getByRole("textbox", { name: "Nome" }), "Notas de novembro");
    expect(frase()).toBe("Vai copiar CFOP e Situação, trocar o que já existe e gravar na base contábil.");
    await usuario.click(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
    expect(pedido()).toEqual({
        nome: "Notas de novembro",
        baseOrigemId: 5,
        baseDestinoId: 2,
        modeWrite: "OVERWRITE",
        updateOriginalBase: true,
        selectedColumns: ["cfop", "situa__o"],
        keysPairs: [{ keysPairId: 1, keyIdentifier: "CHAVE_1", ordem: 0, colunas: { contabil: ["nota", "valor"], fiscal: ["nota", "valor"] } }],
        identificador: expect.any(String),
    });
    expect(startRun).toHaveBeenCalledWith(9);
    await usuario.click(screen.getByText("Voltar do navegador"));
    expect(endereco()).toBe("/bases");
});

it("clique duplo cria e inicia uma vez só", async () => {
    const usuario = await preenchida();
    await usuario.dblClick(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
    expect(createRun).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledTimes(1);
});

it("se a cópia não começa, vai para o resultado, com o motivo", async () => {
    const usuario = await preenchida();
    vi.mocked(startRun).mockRejectedValue(recusa(500, "banco ocupado"));
    await usuario.click(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
    expect(screen.getByTestId("estado")).toHaveTextContent("A cópia não começou: banco ocupado");
});

it("se ela não é criada, tudo fica como estava, e dá para tentar de novo", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValueOnce(recusa(400, "A base escolhida não existe mais."));
    await usuario.click(copiar());
    expect(await screen.findByRole("alert")).toHaveTextContent("A cópia não foi criada. A base escolhida não existe mais.");
    expect(startRun).not.toHaveBeenCalled();
    expect(caixa("CFOP")).toBeChecked();
    await usuario.click(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
});

// ---------------------------------------------------------------- o que mudou em outra janela

const SITUACAO = chave(1, "Nota e valor", ["valor", "cfop"], ["valor", "cfop"]);

it("uma chave que mudou em outra janela não copia: a tela mostra como ela está e pede para conferir", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValueOnce(
        recusa(409, "A chave mudou.", { codigo: "CHAVES_MUDARAM", chaves: [{ id: 1, nome: "Nota e valor", colunas: { contabil: ["valor", "cfop"], fiscal: ["valor", "cfop"] } }] }),
    );
    servidor.chaves = [SITUACAO];
    await usuario.click(copiar());
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "A cópia não foi criada. A chave Nota e valor mudou em Regras: agora compara Valor e CFOP com Valor e CFOP. Confira e copie de novo.",
    );
    expect(startRun).not.toHaveBeenCalled();
    const [daChave] = within(espinha()).getAllByRole("listitem");
    expect(daChave).toHaveTextContent("contábil: Valor, CFOP fiscal: Valor, CFOP");
    expect(daChave).toHaveTextContent("Mudou em Regras. Antes comparava Nota e Valor com Nota e Valor.");
    await usuario.click(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
    expect(vi.mocked(createRun).mock.lastCall![0].keysPairs[0].colunas).toEqual({ contabil: ["valor", "cfop"], fiscal: ["valor", "cfop"] });
});

it("ao voltar para a janela, as chaves são lidas de novo, e a que mudou é marcada", async () => {
    await preenchida();
    servidor.chaves = [SITUACAO];
    voltarAJanela();
    expect(await within(espinha()).findByText(/^Mudou em Regras/)).toBeVisible();
});

it("a chave excluída em outra janela continua na lista, com o nome, e não deixa copiar", async () => {
    const usuario = await preenchida();
    servidor.chaves = [NOTA];
    voltarAJanela();
    expect(await within(espinha()).findByText(/Ela foi excluída/)).toBeVisible();
    expect(lista()).toEqual(["1ª Nota e valor"]);
    await usuario.click(copiar());
    expect(createRun).not.toHaveBeenCalled();
});

it("a chave excluída enquanto a pessoa copia é dita pelo nome", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValueOnce(recusa(409, "x", { codigo: "CHAVES_MUDARAM", chaves: [{ id: 1, nome: null, colunas: null }] }));
    servidor.chaves = [];
    await usuario.click(copiar());
    expect(await screen.findByRole("alert")).toHaveTextContent("A chave Nota e valor foi excluída em Regras.");
    expect(lista()).toEqual(["1ª Nota e valor"]);
});

it("uma base lida de novo sem a coluna escolhida: a cópia não é criada, e a tela diz qual e a tira", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValueOnce(recusa(409, "x", { codigo: "COLUNAS_SUMIRAM", base: 5, colunas: ["situa__o"] }));
    servidor.colunas[5] = DO_RAZAO;
    servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, versao: 2, ingest_job: { id: 77, base_id: 5, status: "DONE" } } : b));
    await usuario.click(copiar());
    expect(await screen.findByRole("alert")).toHaveTextContent("A cópia não foi criada. A base fiscal não tem mais a coluna Situação. Confira e copie de novo.");
    expect(await within(fiscal()).findByText("Esta base não tem a coluna Situação, que saiu da cópia.")).toBeVisible();
    expect(frase()).toBe("Vai copiar CFOP, trocar o que já existe e gravar na base contábil.");
});

it("uma base que outra janela mandou ler de novo: a cópia não é criada, e a tela diz e espera", async () => {
    const usuario = await preenchida();
    const error = 'A base "Livro" está sendo lida de novo. Espere terminar, confira e copie de novo.';
    vi.mocked(createRun).mockRejectedValueOnce(recusa(409, error, { codigo: "BASE_SENDO_LIDA", base: 5 }));
    servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, ingest_status: "RUNNING", ingest_in_progress: true } : b));
    await usuario.click(copiar());
    expect(await screen.findByRole("alert")).toHaveTextContent(`A cópia não foi criada. ${error}`);
    expect(await within(fiscal()).findByText("O arquivo dela está sendo lido. Espere terminar.")).toBeVisible();
    expect(startRun).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- sem resposta

it.each([
    ["sem resposta", new Error("Network Error"), "O app não respondeu."],
    ["com erro do app", recusa(500), "O app encontrou um erro que não soube explicar."],
])("%s, não diz que não foi criada, leva à lista, e tentar de novo repete o mesmo pedido", async (_, erro, motivo) => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValueOnce(erro);
    await usuario.click(copiar());
    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent(`Não dá para saber se a cópia foi criada. ${motivo} Veja em Atribuições ou tente de novo: a mesma cópia não é criada duas vezes.`);
    expect(aviso).not.toHaveTextContent("não foi criada");
    expect(within(aviso).getByRole("link", { name: "Atribuições" })).toHaveAttribute("href", "/atribuicoes");
    await usuario.click(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
    const [primeiro, segundo] = vi.mocked(createRun).mock.calls.map(([p]) => p.identificador);
    expect(segundo).toBe(primeiro);
});

it("outra escolha depois de uma sem resposta é outro pedido", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValueOnce(new Error("Network Error"));
    await usuario.click(copiar());
    await screen.findByRole("alert");
    await usuario.click(caixa("CFOP"));
    await usuario.click(copiar());
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(2));
    const [primeiro, segundo] = vi.mocked(createRun).mock.calls.map(([p]) => p.identificador);
    expect(segundo).not.toBe(primeiro);
});

it("de volta a uma escolha que ficou sem resposta, é o mesmo pedido, mesmo com outra no meio", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValue(new Error("Network Error"));
    const copiarSemResposta = async (vez: number) => {
        await usuario.click(copiar());
        await waitFor(() => expect(createRun).toHaveBeenCalledTimes(vez));
        await screen.findByRole("alert");
    };
    await copiarSemResposta(1);
    await marcar(usuario, "CFOP");
    await copiarSemResposta(2);
    await marcar(usuario, "CFOP");
    // De volta às mesmas, na mesma ordem.
    await marcar(usuario, "Situação");
    await marcar(usuario, "Situação");
    await copiarSemResposta(3);
    const [a, b, deNovo] = vi.mocked(createRun).mock.calls.map(([p]) => p);
    expect(deNovo).toEqual(a);
    expect(b.identificador).not.toBe(a.identificador);
});

it("enquanto envia, Cancelar não sai da tela", async () => {
    const usuario = await preenchida();
    let responder = (_: never) => {};
    vi.mocked(createRun).mockReturnValue(new Promise((ok) => (responder = ok)));
    await usuario.click(copiar());
    const cancelar = screen.getByRole("button", { name: "Cancelar" });
    expect(cancelar).toHaveAttribute("aria-disabled", "true");
    await usuario.click(cancelar);
    expect(endereco()).toBe("/atribuicoes/new");
    responder(resposta({ id: 9 }));
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
});

// ---------------------------------------------------------------- o que vai acontecer

it("Manter diz o que conta como vazio", async () => {
    await abrir();
    expect(screen.getByRole("radio", { name: "Manter o que está lá" })).toHaveAccessibleDescription("Preenche as vazias e as com 0, mas não 0,00 em texto");
});

it("o rodapé diz cada combinação de trocar ou manter, gravar ou não", async () => {
    const usuario = await preenchida();
    await usuario.click(screen.getByRole("radio", { name: "Manter o que está lá" }));
    expect(frase()).toBe("Vai copiar CFOP e Situação, manter o que já existe e gravar na base contábil.");
    await usuario.click(caixa("Gravar também na base"));
    expect(frase()).toBe("Vai copiar CFOP e Situação e manter o que já existe, só no resultado. A base contábil não muda.");
    await usuario.click(screen.getByRole("radio", { name: "Trocar pelo da origem" }));
    expect(frase()).toBe("Vai copiar CFOP e Situação e trocar o que já existe, só no resultado. A base contábil não muda.");
    await usuario.click(caixa("CFOP"));
    expect(frase()).toBe("Vai copiar Situação só no resultado. A base contábil não muda.");
    await usuario.click(caixa("Gravar também na base"));
    expect(frase()).toBe("Vai copiar Situação e gravar na base contábil, em uma coluna nova.");
});

it("gravar na base diz como voltar atrás e que as conciliações feitas não mudam", async () => {
    const usuario = await abrir();
    const gravar = caixa("Gravar também na base");
    expect(gravar).toHaveAccessibleDescription(/O app não desfaz a cópia\..*Conciliações já feitas não mudam\./);
    await usuario.click(gravar);
    expect(gravar).toHaveAccessibleDescription("Sem marcar, só o resultado muda");
});

// ---------------------------------------------------------------- o sentido

it("inverter troca os papéis das bases, que ficam onde estão, e tira as colunas escolhidas", async () => {
    const usuario = await preenchida();
    await usuario.click(inverter());
    expect(inverter()).toHaveAccessibleName(/^Da contábil para a fiscal/);
    expect(campo("Base contábil")).toHaveTextContent("Razão 223, 11/2025");
    expect(campo("Base fiscal")).toHaveTextContent("Livro de Entradas, 11/2025");
    expect(within(fiscal()).getByRole("checkbox", { name: "Gravar também na base" })).toBeChecked();
    expect(within(contabil()).getByRole("checkbox", { name: "CFOP" })).not.toBeChecked();
    expect(within(espinha()).getByText(/As 2 colunas escolhidas saíram/)).toBeVisible();
    expect(frase()).toBe("Falta escolher as colunas.");
    await marcar(usuario, "Valor");
    await usuario.click(copiar());
    await waitFor(() => expect(createRun).toHaveBeenCalled());
    expect(pedido()).toMatchObject({ baseOrigemId: 2, baseDestinoId: 5, selectedColumns: ["valor"] });
});

// ---------------------------------------------------------------- as bases

it("cada lado só oferece as dele, da mais nova para a mais antiga, e diz por que uma não serve", async () => {
    servidor.bases = [
        ...servidor.bases,
        base(3, "CONTABIL", "Razão 223", "12/2025", { tabela_sqlite: null }),
        base(6, "CONTABIL", "Razão velho", "01/2025", { tabela_sqlite: null, ingest_status: "FAILED", ingest_job: { id: 1, base_id: 6, status: "FAILED", erro: "planilha vazia" } }),
    ];
    const usuario = await abrir();
    const vistas = await opcoes(usuario, "Base contábil");
    expect(vistas.map((o) => o.textContent)).toEqual([
        "Razão 223, 12/2025O arquivo ainda não foi lido. Abra Bases para ler.",
        "Razão 223, 11/20251.034 linhas",
        "Razão 223, 10/20251.034 linhas",
        "Razão velho, 01/2025A leitura do arquivo falhou: planilha vazia",
    ]);
    expect(vistas.map((o) => o.getAttribute("aria-disabled"))).toEqual(["true", null, null, "true"]);
});

it("escolher uma base traz a outra do mesmo período, que acompanha até a pessoa escolher", async () => {
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    expect(campo("Base fiscal")).toHaveTextContent("Livro de Entradas, 11/2025");
    expect(campo("Base fiscal")).toHaveAccessibleDescription(/mesmo período/);
    await escolher(usuario, "Base contábil", "Razão 223, 10/2025");
    expect(campo("Base fiscal")).toHaveTextContent("Livro de Entradas, 10/2025");
    await escolher(usuario, "Base fiscal", "Livro de Entradas, 11/2025");
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await escolher(usuario, "Base contábil", "Razão 223, 10/2025");
    expect(campo("Base fiscal")).toHaveTextContent("Livro de Entradas, 11/2025");
});

it("a base que entrou sozinha e foi excluída não diz mais por que entrou", async () => {
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    servidor.bases = servidor.bases.filter((b) => b.id !== 5);
    voltarAJanela();
    await waitFor(() => expect(campo("Base fiscal")).toHaveAccessibleDescription("Esta base foi excluída. Escolha outra."));
});

it("com duas do mesmo período, não escolhe por ninguém", async () => {
    servidor.bases.push(base(7, "FISCAL", "Outro livro", "11/2025"));
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    expect(campo("Base fiscal")).toHaveTextContent("Escolher base");
});

// ---------------------------------------------------------------- as chaves

it("a única chave que serve às duas bases já entra, e a tela diz", async () => {
    servidor.chaves = [DOCUMENTO, NOTA];
    const usuario = await abrir();
    expect(lista()).toEqual([]);
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await waitFor(() => expect(lista()).toEqual(["1ª Nota"]));
    expect(within(espinha()).getByText(/única que serve/)).toBeVisible();
});

it("as chaves que servem vêm antes, e a outra diz a coluna que falta e não deixa copiar", async () => {
    servidor.chaves = [DOCUMENTO, NOTA_E_VALOR, NOTA];
    servidor.colunas[1] = colunas("Documento", "Valor");
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await marcar(usuario, "CFOP");
    const vistas = await opcoes(usuario, "Adicionar chave");
    expect(vistas.map((o) => o.textContent)).toEqual([
        "Notacontábil: Nota fiscal: Nota ",
        "Nota e valorcontábil: Nota, Valor fiscal: Nota, Valor ",
        "DocumentoA contábil não tem a coluna Documento",
    ]);
    await usuario.click(vistas[2]);
    expect(lista()).toEqual(["1ª Documento"]);
    await usuario.click(copiar());
    expect(createRun).not.toHaveBeenCalled();
    expect(within(espinha()).getByText(/A contábil não tem a coluna Documento/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Remover Documento" })).toHaveFocus();
});

it("uma chave com número diferente de colunas, ou sem um dos lados, não serve", async () => {
    servidor.chaves = [chave(7, "Torta", ["nota", "valor"], ["nota"]), { ...NOTA, id: 8, nome: "Manca", fiscal_key: null }];
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await screen.findByRole("checkbox", { name: "CFOP" });
    expect((await opcoes(usuario, "Adicionar chave")).map((o) => o.textContent)).toEqual([
        "MancaFalta o lado fiscal",
        "TortaSão 2 colunas na contábil e 1 na fiscal",
    ]);
});

it("as chaves mudam de lugar e saem pelo teclado, e o foco continua nelas", async () => {
    servidor.chaves = [NOTA_E_VALOR, NOTA];
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await marcar(usuario, "CFOP");
    await escolher(usuario, "Adicionar chave", "Nota e valor");
    await escolher(usuario, "Adicionar chave", "Nota");
    expect(lista()).toEqual(["1ª Nota e valor", "2ª Nota"]);
    screen.getByRole("button", { name: "Subir Nota" }).focus();
    await usuario.keyboard("{Enter}");
    expect(lista()).toEqual(["1ª Nota", "2ª Nota e valor"]);
    expect(screen.getByRole("button", { name: "Descer Nota" })).toHaveFocus();
    await usuario.click(copiar());
    await waitFor(() => expect(createRun).toHaveBeenCalled());
    expect(pedido().keysPairs).toMatchObject([
        { keysPairId: 2, keyIdentifier: "CHAVE_1", ordem: 0 },
        { keysPairId: 1, keyIdentifier: "CHAVE_2", ordem: 1 },
    ]);
});

it("remover a última chave leva o foco para Adicionar, e ela não volta sozinha", async () => {
    const usuario = await preenchida();
    await usuario.click(screen.getByRole("button", { name: "Remover Nota e valor" }));
    expect(lista()).toEqual([]);
    expect(campo("Adicionar chave")).toHaveFocus();
    expect(frase()).toBe("Falta escolher a chave.");
});

it("sem chave nenhuma, leva a criar uma, e na volta tudo está como ficou", async () => {
    servidor.chaves = [];
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await marcar(usuario, "CFOP");
    await usuario.click(screen.getByRole("radio", { name: "Manter o que está lá" }));
    await usuario.click(within(espinha()).getByRole("link", { name: "Criar chave" }));
    expect(endereco()).toBe("/regras/chaves/nova");
    expect(screen.getByTestId("estado")).toHaveTextContent('{"volta":1,"de":"atribuicao"}');
    servidor.chaves = [NOTA];
    await usuario.click(screen.getByText("Voltar do navegador"));
    await waitFor(() => expect(lista()).toEqual(["1ª Nota"]));
    expect(campo("Base contábil")).toHaveTextContent("Razão 223, 11/2025");
    expect(caixa("CFOP")).toBeChecked();
    expect(screen.getByRole("radio", { name: "Manter o que está lá" })).toBeChecked();
});

// ---------------------------------------------------------------- as colunas

it("diz quais já existem no destino", async () => {
    await preenchida();
    expect(caixa("CFOP")).toHaveAccessibleDescription("Já existe na contábil");
    expect(caixa("Situação")).not.toHaveAccessibleDescription();
});

it("se no destino ela tem outro título, diz qual", async () => {
    servidor.colunas[2] = [...DO_RAZAO.slice(0, 2), coluna("Código fiscal", 2, { sqlite_name: "cfop" })];
    await preenchida();
    expect(caixa("CFOP")).toHaveAccessibleDescription("Já existe na contábil, com o título Código fiscal");
});

it("a ABS de uma coluna de valor de antes, que só a tabela tem, serve de chave e aparece com o nome que o app lhe dá", async () => {
    servidor.foraDaLista[2] = ["abs_valor"];
    // Na de outubro ela ainda é a ABS.
    servidor.colunas[1] = [...DO_RAZAO, coluna("ABS", 9, { sqlite_name: "abs_valor", letra: null, derivada: "ABS" })];
    servidor.colunas[5] = [...DO_LIVRO, coluna("ABS", 9, { sqlite_name: "abs_valor", letra: null, derivada: "ABS" })];
    servidor.chaves = [chave(1, "Pela ABS", ["abs_valor"], ["valor"])];
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    expect(await screen.findByRole("checkbox", { name: "ABS" })).toHaveAccessibleDescription("Já existe na contábil, com o título ABS de Valor");
    await waitFor(() => expect(lista()).toEqual(["1ª Pela ABS"]));
    expect(within(espinha()).getAllByRole("listitem")[0]).toHaveTextContent("contábil: ABS de Valor fiscal: Valor");
});

it("colunas de mesmo título dizem a letra que têm na planilha, e a do app diz que é dele", async () => {
    servidor.colunas[5] = [
        coluna("Nota", 0), coluna("Valor", 1), coluna("CFOP", 2), coluna("Situação", 3), coluna("Valor", 4, { sqlite_name: "valor_2" }),
        coluna("Valor", 5, { sqlite_name: "abs_valor", derivada: "ABS", letra: null }),
    ];
    await preenchida();
    for (const nome of ["Valor, coluna B", "Valor, coluna E", "Valor, criada pelo app"]) expect(caixa(nome)).toBeVisible();
});

it("ao gravar, não oferece a ABS e a Inverter que o app refaz no destino, e diz por quê", async () => {
    const derivadas = [coluna("ABS Valor", 8, { sqlite_name: "abs_valor", derivada: "ABS" })];
    servidor.colunas[2] = [...DO_RAZAO, ...derivadas];
    servidor.colunas[5] = [...DO_LIVRO, ...derivadas];
    servidor.valor[2] = "valor";
    const usuario = await preenchida();
    expect(screen.queryByRole("checkbox", { name: "ABS Valor" })).toBeNull();
    expect(within(fiscal()).getByText(/^ABS Valor não aparece: ao gravar, o app a calcula de novo na contábil/)).toBeVisible();
    await marcar(usuario, "Valor");
    expect(within(fiscal()).getByText(/ABS Valor será refeita com os valores copiados/)).toBeVisible();
    await usuario.click(caixa("Gravar também na base"));
    await marcar(usuario, "ABS Valor");
    expect(frase()).toContain("e ABS Valor");
    await usuario.click(caixa("Gravar também na base"));
    expect(frase()).not.toContain("ABS Valor");
});

it("com muitas colunas, há busca, e as escolhidas ficam sempre à vista e saem com um clique", async () => {
    servidor.colunas[5] = [...DO_LIVRO, ...Array.from({ length: 45 }, (_, i) => coluna(`Extra ${i}`, i + 5))];
    const usuario = await preenchida();
    await usuario.type(screen.getByRole("searchbox", { name: "Procurar coluna" }), "extra 4");
    expect(within(fiscal()).getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(["Extra 4", "Extra 40", "Extra 41", "Extra 42", "Extra 43", "Extra 44"]);
    await usuario.click(screen.getByRole("button", { name: "Tirar CFOP" }));
    expect(frase()).toContain("Vai copiar Situação");
    expect(screen.getByRole("button", { name: "Tirar Situação" })).toHaveFocus();
    await usuario.clear(screen.getByRole("searchbox", { name: "Procurar coluna" }));
    await usuario.type(screen.getByRole("searchbox", { name: "Procurar coluna" }), "zzz");
    expect(within(fiscal()).getByText("Nenhuma coluna com “zzz”.")).toBeVisible();
});

it("trocar a base de origem mantém as colunas que ela também tem e diz qual saiu", async () => {
    servidor.colunas[4] = colunas("Nota", "Valor", "CFOP");
    const usuario = await preenchida();
    await escolher(usuario, "Base fiscal", "Livro de Entradas, 10/2025");
    expect(await within(fiscal()).findByText("Esta base não tem a coluna Situação, que saiu da cópia.")).toBeVisible();
    expect(caixa("CFOP")).toBeChecked();
    expect(frase()).toBe("Vai copiar CFOP, trocar o que já existe e gravar na base contábil.");
});

// ---------------------------------------------------------------- o que falta

it("o que falta é dito no campo, com o foco no primeiro", async () => {
    const usuario = await abrir();
    await usuario.click(copiar());
    expect(createRun).not.toHaveBeenCalled();
    expect(campo("Base contábil")).toHaveFocus();
    expect(campo("Base contábil")).toBeInvalid();
    expect(campo("Base contábil")).toHaveAccessibleDescription("Escolha a base contábil.");
    expect(campo("Base fiscal")).toHaveAccessibleDescription("Escolha a base fiscal.");
    expect(within(espinha()).getByText("Escolha ao menos uma chave.")).toBeVisible();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await waitFor(() => expect(lista()).toHaveLength(1));
    await usuario.click(copiar());
    expect(within(fiscal()).getByText("Escolha ao menos uma coluna.")).toBeVisible();
    expect(caixa("Nota")).toHaveFocus();
});

it("uma base que deixa de servir com a tela aberta é dita no campo e não deixa copiar", async () => {
    const usuario = await preenchida();
    servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, ingest_in_progress: true } : b));
    window.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(campo("Base fiscal")).toHaveAccessibleDescription(/está sendo lido/));
    await usuario.click(copiar());
    expect(createRun).not.toHaveBeenCalled();
});

it("se as colunas de uma base não vêm, diz e deixa tentar de novo", async () => {
    vi.mocked(fetchBasePreview).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    expect(await screen.findByText("Não foi possível carregar as colunas: banco ocupado")).toBeVisible();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(lista()).toEqual(["1ª Nota e valor"]));
});

it("se bases e chaves não vêm, a tela diz e tenta de novo", async () => {
    vi.mocked(fetchKeysPairs).mockRejectedValueOnce(recusa(500, "banco ocupado"));
    const usuario = montar();
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Copiar colunas" })).toBeVisible();
});

it("sem base de um lado, a área tracejada leva a importar", async () => {
    servidor.bases = [RAZAO_11];
    const usuario = await abrir();
    await usuario.click(within(fiscal()).getByRole("button", { name: "Importar base fiscal" }));
    expect(endereco()).toBe("/bases/new?lado=FISCAL");
});

// ---------------------------------------------------------------- sair

it("Cancelar volta para a lista com o filtro dela", async () => {
    const usuario = await abrir({ pathname: "/atribuicoes", search: "?situacao=falhou" }, { daLista: true });
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(endereco()).toBe("/atribuicoes?situacao=falhou");
});

it("outra atribuição nova começa limpa", async () => {
    const usuario = await preenchida();
    await usuario.click(copiar());
    await waitFor(() => expect(endereco()).toBe("/atribuicoes/9"));
    await usuario.click(await screen.findByRole("link", { name: "De novo" }));
    expect(await screen.findByRole("combobox", { name: "Base contábil" })).toHaveTextContent("Escolher base");
});

// ---------------------------------------------------------------- sem título

const COM_SEM_TITULO = [...DO_LIVRO, coluna("", 5, { sqlite_name: "col_5" })];

it("a chave de coluna sem título diz a letra dela na planilha", async () => {
    servidor.colunas[5] = COM_SEM_TITULO;
    servidor.chaves = [chave(1, "Nota", ["nota"], ["col_5"])];
    const usuario = await abrir();
    await escolher(usuario, "Base contábil", "Razão 223, 11/2025");
    await waitFor(() => expect(lista()).toEqual(["1ª Nota"]));
    expect(within(espinha()).getByText(/Sem título, coluna F/)).toBeVisible();
    expect(espinha()).not.toHaveTextContent("col_5");
});

it("a coluna sem título escolhida numa base não passa sozinha para outra", async () => {
    servidor.bases = servidor.bases.map((b) => ({ ...b, leituras: 3 }));
    servidor.colunas = { ...servidor.colunas, 4: COM_SEM_TITULO, 5: COM_SEM_TITULO };
    const usuario = await preenchida();
    await marcar(usuario, "Sem título, coluna F");
    await escolher(usuario, "Base fiscal", "Livro de Entradas, 10/2025");
    expect(await within(fiscal()).findByText("Sem título, coluna F saiu da cópia: a base mudou, e sem título não dá para saber se é a mesma. Confira e marque de novo.")).toBeVisible();
    expect(caixa("Sem título, coluna F")).not.toBeChecked();
    expect(caixa("CFOP")).toBeChecked();

    await marcar(usuario, "Sem título, coluna F");
    expect(within(fiscal()).queryByText(/saiu da cópia/)).toBeNull();
    await usuario.click(copiar());
    expect(pedido()).toMatchObject({ baseOrigemId: 4, selectedColumns: ["cfop", "situa__o", "col_5"], leiturasDaOrigem: 3 });
});

it("lida de novo em outra janela, a base tira a sem título da cópia", async () => {
    servidor.bases = servidor.bases.map((b) => ({ ...b, leituras: 1 }));
    servidor.colunas[5] = COM_SEM_TITULO;
    const usuario = await preenchida();
    await marcar(usuario, "Sem título, coluna F");
    servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, leituras: 2, versao: 2 } : b));
    voltarAJanela();
    expect(await within(fiscal()).findByText(/^Sem título, coluna F saiu da cópia/)).toBeVisible();
    expect(caixa("CFOP")).toBeChecked();
});

it("se o app recusa por uma coluna sem título, a tela diz o motivo", async () => {
    const usuario = await preenchida();
    vi.mocked(createRun).mockRejectedValue(recusa(409, "Não dá para saber se é a mesma.", { codigo: "SEM_TITULO" }));
    await usuario.click(copiar());
    expect(await screen.findByRole("alert")).toHaveTextContent("A cópia não foi criada. Não dá para saber se é a mesma.");
});
