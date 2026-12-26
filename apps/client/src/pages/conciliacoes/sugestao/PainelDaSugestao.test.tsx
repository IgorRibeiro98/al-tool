import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getBaseColumns } from "@/services/baseService";
import {
    cancelarBusca,
    comecarBusca,
    lerBusca,
    salvarSugestao,
    type EstadoDaBusca,
    type OpcaoDeValor,
    type Proposta,
} from "@/services/sugestaoDeRegraService";
import { PainelDaSugestao } from "./PainelDaSugestao";
import { porQueEscolher, provaDaPrincipal, provaDasPerdidas, provaDasProtecoes } from "./proposta";

vi.mock("@/services/baseService");
vi.mock("@/services/sugestaoDeRegraService");

const coluna = (sqlite_name: string, excel_name: string | null, i: number, campos: Partial<BaseColumn> = {}): BaseColumn => ({
    sqlite_name,
    excel_name,
    col_index: i,
    letra: "ABCDEFGH"[i],
    ...campos,
});
const DA_CONTABIL = [
    coluna("nota_fiscal", "Nota Fiscal", 0),
    coluna("per_odo", "Período", 1),
    coluna("divis_o", "Divisão", 2),
    coluna("montante", "Montante", 3),
    coluna("empresa", "Empresa", 4),
    coluna("col_5", null, 5),
    coluna("abs_montante", "ABS de Montante", 6, { letra: null, derivada: "ABS" }),
];
const DA_FISCAL = [
    coluna("n__da_nota", "Nº da nota", 0),
    coluna("per_odo", "Período", 1),
    coluna("divis_o", "Divisão", 2),
    coluna("icms_st", "ICMS ST", 3),
    coluna("icms_st_ajustado", "ICMS ST ajustado", 4),
    coluna("empresa", "Empresa", 5),
    coluna("frete", "Frete", 6),
];

const opcao = (b: string, tituloB: string, batem: number, campos: Partial<OpcaoDeValor> = {}): OpcaoDeValor => ({
    a: "montante",
    b,
    tituloA: "Montante",
    tituloB,
    iguaisA: [],
    iguaisB: [],
    batem,
    trocado: 0,
    inverter: false,
    ...campos,
});
const ST = opcao("icms_st", "ICMS ST", 9_024, { trocado: 1_200 });
const AJUSTADO = opcao("icms_st_ajustado", "ICMS ST ajustado", 6_400);
const FRETE = opcao("frete", "Frete", 0);
const NOTA = { a: "nota_fiscal", b: "n__da_nota", tituloA: "Nota Fiscal", tituloB: "Nº da nota", principal: true };
const PERIODO = { a: "per_odo", b: "per_odo", tituloA: "Período", tituloB: "Período", principal: false };
const DIVISAO = { a: "divis_o", b: "divis_o", tituloA: "Divisão", tituloB: "Divisão", principal: false };

const proposta = (campos: Partial<Proposta> = {}): Proposta => ({
    bases: { a: { id: 1, nome: "Razão", periodo: "01/2030", leituras: 1 }, b: { id: 2, nome: "Livro", periodo: "01/2030", leituras: 3 } },
    aviso: null,
    nome: "Razão × Livro",
    chave: [NOTA, PERIODO, DIVISAO],
    contagem: { notasA: 9_410, emComum: 9_350, linhasA: 9_700, linhasB: 9_800, perdidas: 18 },
    valor: { clara: true, naChave: false, opcoes: [ST] },
    cancelamento: { coluna: "cancelada", titulo: "Cancelada", valores: [{ valor: "N", linhas: 9_000 }, { valor: "S", linhas: 1_548 }], cancelado: "S" },
    estorno: {
        estornoC: "estorno_c_",
        documento: "n__doc_",
        soma: "montante",
        titulos: { estornoC: "Estorno c/", documento: "Nº doc.", soma: "Montante" },
        citados: 0,
        comPar: 0,
        marcada: false,
    },
    ...campos,
});
const EM_DUVIDA = proposta({ valor: { clara: false, naChave: false, opcoes: [ST, AJUSTADO] } });

const resposta = (data: unknown) => ({ data }) as never;
const pronta = (p: Proposta): EstadoDaBusca => ({ estado: "pronta", etapa: null, proposta: p, erro: null, codigo: null });
const fazendo = (etapa: string): EstadoDaBusca => ({ estado: "procurando", etapa, proposta: null, erro: null, codigo: null });
const recusa = (status: number, data: unknown) => Object.assign(new Error("recusado"), { response: { status, data } });
const adiada = () => {
    let responder!: (valor: unknown) => void;
    let falhar!: (erro: unknown) => void;
    const promessa = new Promise<never>((ok, erro) => {
        responder = ok as typeof responder;
        falhar = erro;
    });
    return { promessa, responder, falhar };
};

/** O que cada busca responde, na ordem em que foram pedidas. A última vale para as seguintes. */
let respostas: Array<EstadoDaBusca | Promise<never>>;
beforeEach(() => {
    vi.resetAllMocks();
    respostas = [pronta(proposta())];
    let pedidas = 0;
    vi.mocked(comecarBusca).mockImplementation(async () => resposta({ id: String(++pedidas) }));
    vi.mocked(lerBusca).mockImplementation(async (id) => {
        const dela = respostas[Math.min(Number(id), respostas.length) - 1];
        return dela instanceof Promise ? dela : resposta(dela);
    });
    vi.mocked(cancelarBusca).mockResolvedValue(undefined);
    vi.mocked(salvarSugestao).mockResolvedValue(resposta({ conciliacao: 7, estorno: null, cancelamento: 8 }));
    vi.mocked(getBaseColumns).mockImplementation(async (id) => resposta({ data: id === 1 ? DA_CONTABIL : DA_FISCAL }));
});
afterEach(() => vi.useRealTimers());

const BASES = { a: [{ id: 1 }, { id: 3 }] as Base[], b: [{ id: 2 }] as Base[] };

function montar({ aoSalvar = vi.fn(async () => {}), estrito = false }: { aoSalvar?: () => Promise<void>; estrito?: boolean } = {}) {
    const aoFechar = vi.fn();
    function Tela() {
        const [aberto, setAberto] = useState(false);
        return (
            <main tabIndex={-1}>
                <button onClick={() => setAberto(true)}>Abrir</button>
                <PainelDaSugestao
                    aberto={aberto}
                    bases={BASES}
                    aoFechar={() => {
                        aoFechar();
                        setAberto(false);
                    }}
                    aoSalvar={aoSalvar}
                />
            </main>
        );
    }
    const cache = new QueryClient();
    const conteudo = (
        <QueryClientProvider client={cache}>
            <Tela />
        </QueryClientProvider>
    );
    const { unmount } = render(estrito ? <StrictMode>{conteudo}</StrictMode> : conteudo);
    const usuario = userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {});
    return { usuario, sair: unmount, aoFechar, aoSalvar };
}
type Usuario = ReturnType<typeof userEvent.setup>;
async function abrir(opcoes?: Parameters<typeof montar>[0]) {
    const tela = montar(opcoes);
    await tela.usuario.click(screen.getByRole("button", { name: "Abrir" }));
    return tela;
}
/** Aberto, com a proposta e as colunas na tela. */
async function comProposta(opcoes?: Parameters<typeof montar>[0]) {
    const tela = await abrir(opcoes);
    await screen.findByRole("button", { name: "Salvar e usar" });
    await waitFor(() => expect(campo("Coluna principal, contábil")).toBeEnabled());
    return tela;
}

const painel = () => screen.queryByRole("dialog");
const campo = (nome: string) => screen.getByRole("combobox", { name: nome });
const radio = (nome: string) => screen.getByRole("radio", { name: nome });
const caixa = (nome: string) => screen.getByRole("checkbox", { name: nome });
const botao = (nome: string) => screen.getByRole("button", { name: nome });
const salvar = () => botao("Salvar e usar");
const escolher = async (usuario: Usuario, qual: string, opcaoNova: string) => {
    await usuario.click(campo(qual));
    await usuario.click(await screen.findByRole("option", { name: opcaoNova }));
};
const buscas = () => vi.mocked(comecarBusca).mock.calls.map(([p]) => p);
const enviados = () => vi.mocked(salvarSugestao).mock.calls.map(([p]) => p);
/** A tela reconhece o código; a frase pode mudar. */
const SUMIU = { error: "A coluna saiu da base. Procure de novo.", codigo: "COLUNA_SUMIU" };
const CHAVE = [["nota_fiscal", "n__da_nota"], ["per_odo", "per_odo"], ["divis_o", "divis_o"]];

describe("a busca", () => {
    it("começa ao abrir, diz a etapa e pergunta de segundo em segundo até ficar pronta", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        respostas = [fazendo("Procurando a ligação entre as bases")];
        await abrir();
        expect(await screen.findByText("Procurando a ligação entre as bases")).toHaveAttribute("role", "status");
        expect(buscas()).toEqual([{ a: [1, 3], b: [2] }]);
        expect(screen.queryByRole("button", { name: "Salvar e usar" })).toBeNull();
        expect(lerBusca).toHaveBeenCalledTimes(1);

        respostas = [fazendo("Comparando os valores")];
        await act(() => vi.advanceTimersByTimeAsync(1_000));
        expect(screen.getByText("Comparando os valores")).toBeInTheDocument();
        respostas = [pronta(proposta())];
        await act(() => vi.advanceTimersByTimeAsync(1_000));
        expect(salvar()).toBeInTheDocument();
        const perguntas = vi.mocked(lerBusca).mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(5_000));
        expect(lerBusca).toHaveBeenCalledTimes(perguntas);
    });

    it("não pergunta de novo enquanto a resposta não chega", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        respostas = [adiada().promessa];
        await abrir();
        await waitFor(() => expect(lerBusca).toHaveBeenCalled());
        await act(() => vi.advanceTimersByTimeAsync(5_000));
        expect(lerBusca).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["Cancelar", (u: Usuario) => u.click(botao("Cancelar"))],
        ["o X", (u: Usuario) => u.click(botao("Fechar"))],
        ["Esc", (u: Usuario) => u.keyboard("{Escape}")],
        ["o clique fora", (u: Usuario) => u.click(document.querySelector("[data-state=open].fixed.inset-0")!)],
    ])("%s cancela a busca e fecha", async (_, fechar) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        respostas = [fazendo("Comparando os valores")];
        const { usuario } = await abrir();
        await screen.findByText("Comparando os valores");
        await fechar(usuario);
        await waitFor(() => expect(painel()).toBeNull());
        expect(vi.mocked(cancelarBusca).mock.calls).toEqual([["1"]]);
        const perguntas = vi.mocked(lerBusca).mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(5_000));
        expect(lerBusca).toHaveBeenCalledTimes(perguntas);
    });

    it("sair da tela cancela, mesmo antes de a busca ter número", async () => {
        const criada = adiada();
        vi.mocked(comecarBusca).mockReturnValue(criada.promessa);
        const { sair } = await abrir();
        await waitFor(() => expect(comecarBusca).toHaveBeenCalled());
        sair();
        expect(cancelarBusca).not.toHaveBeenCalled();
        await act(async () => criada.responder({ data: { id: "tarde" } }));
        expect(cancelarBusca).toHaveBeenCalledWith("tarde");
        expect(lerBusca).not.toHaveBeenCalled();
    });

    it("pronta, fechar não cancela nada, e abrir outra vez procura do zero", async () => {
        const { usuario } = await comProposta();
        await usuario.clear(screen.getByRole("textbox", { name: "Nome da regra" }));
        await usuario.click(botao("Cancelar"));
        await waitFor(() => expect(painel()).toBeNull());
        expect(cancelarBusca).not.toHaveBeenCalled();
        await usuario.click(botao("Abrir"));
        expect(await screen.findByRole("textbox", { name: "Nome da regra" })).toHaveValue("Razão × Livro");
        expect(buscas()[1]).toEqual({ a: [1, 3], b: [2] });
    });

    it("funciona no modo estrito, em que o efeito roda duas vezes", async () => {
        await comProposta({ estrito: true });
        expect(salvar()).toBeInTheDocument();
    });

    it.each([
        ["404", () => Promise.reject(recusa(404, { error: "Essa busca já não existe." })), "A busca parou."],
        ["cancelada por outra coisa", async () => resposta({ estado: "cancelada", etapa: null, proposta: null, erro: null }), "A busca parou."],
        [
            "uma conciliação",
            async () => resposta({ estado: "cancelada", etapa: null, proposta: null, erro: "Uma conciliação começou. Procure de novo quando ela terminar." }),
            "Uma conciliação começou. Procure de novo quando ela terminar.",
        ],
        [
            "sem proposta",
            async () => resposta({ estado: "falhou", etapa: null, proposta: null, erro: "Nenhuma coluna liga estas duas bases. Crie a regra à mão." }),
            "Nenhuma coluna liga estas duas bases. Crie a regra à mão.",
        ],
        ["sem resposta", () => Promise.reject(new Error("rede")), "A busca parou. O app não respondeu. Veja se ele ainda está aberto e tente de novo."],
    ])("parou (%s): diz o que houve e procura de novo", async (_, responder, dito) => {
        vi.mocked(lerBusca).mockImplementationOnce(responder as never);
        const { usuario } = await abrir();
        expect(await screen.findByRole("alert")).toHaveTextContent(dito);
        await usuario.click(botao("Procurar de novo"));
        expect(await screen.findByRole("button", { name: "Salvar e usar" })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("o pedido recusado diz por quê", async () => {
        vi.mocked(comecarBusca).mockRejectedValueOnce(recusa(400, { error: "Escolha uma base já lida de cada lado." }));
        await abrir();
        expect(await screen.findByRole("alert")).toHaveTextContent("Escolha uma base já lida de cada lado.");
    });
});

describe("a proposta", () => {
    it("clara: vem preenchida, com a prova de cada parte", async () => {
        respostas = [pronta(proposta({ aviso: "A busca usou as bases de 01/2030." }))];
        await comProposta();
        expect(painel()).toHaveAccessibleName("Regra proposta para Razão 01/2030 × Livro 01/2030");
        expect(screen.getByText("A busca usou as bases de 01/2030.")).toBeInTheDocument();
        expect(campo("Coluna principal, contábil")).toHaveTextContent("Nota Fiscal");
        expect(campo("Coluna principal, fiscal")).toHaveTextContent("Nº da nota");
        expect(screen.getByText("9.350 de 9.410 notas existem nas duas bases")).toBeInTheDocument();
        expect(screen.getByText("separa meses")).toBeInTheDocument();
        expect(screen.getByText("As outras colunas evitam juntar notas diferentes de mesmo número.")).toBeInTheDocument();
        expect(screen.getByText("18 notas deixam de ter par com as colunas que protegem a chave.")).toBeInTheDocument();
        expect(radio("Montante = ICMS ST")).toBeChecked();
        expect(radio("Montante = ICMS ST")).toHaveAccessibleDescription("bate em 9.024 notas");
        expect(caixa("Cancelamento")).toBeChecked();
        expect(caixa("Cancelamento")).toHaveAccessibleDescription(/Cancelada = S\s*tira 1\.548 linhas da conta/);
        expect(caixa("Estorno")).not.toBeChecked();
        expect(caixa("Estorno")).toHaveAccessibleDescription(/Estorno c\/ e Nº doc\., somando Montante\s*Não há estornos nestas bases para confirmar/);
    });

    it("sem coluna de cancelamento nem de estorno, as etapas não aparecem", async () => {
        respostas = [pronta(proposta({ cancelamento: null, estorno: null }))];
        await comProposta();
        expect(screen.queryByRole("checkbox", { name: "Cancelamento" })).toBeNull();
        expect(screen.queryByRole("checkbox", { name: "Estorno" })).toBeNull();
    });

    it("quase empate: nada marcado, e Salvar pede a coluna de valor", async () => {
        respostas = [pronta(EM_DUVIDA)];
        const { usuario } = await comProposta();
        expect(screen.getByText("Mais de uma opção bate em muitas notas. Escolha a certa.")).toBeInTheDocument();
        for (const opcaoDeValor of screen.getAllByRole("radio")) expect(opcaoDeValor).not.toBeChecked();
        await usuario.click(salvar());
        // Com o sinal de erro, como o resto da tela.
        expect(screen.getByText("Escolha a coluna de valor.").previousElementSibling).toHaveClass("text-marca-erro");
        expect(screen.getByRole("radiogroup", { name: "Coluna de valor" })).toHaveAccessibleDescription(
            "Mais de uma opção bate em muitas notas. Escolha a certa. Escolha a coluna de valor.",
        );
        expect(radio("Montante = ICMS ST")).toHaveFocus();
        expect(salvarSugestao).not.toHaveBeenCalled();

        await usuario.click(radio("Montante = ICMS ST ajustado"));
        expect(screen.queryByText("Escolha a coluna de valor.")).toBeNull();
        await usuario.click(salvar());
        expect(enviados()[0].valor).toEqual({ a: "montante", b: "icms_st_ajustado", inverter: false });
    });

    it("o sinal vem como proposto, e trocá-lo troca a contagem", async () => {
        respostas = [pronta(proposta({ valor: { clara: true, naChave: false, opcoes: [{ ...ST, batem: 1, trocado: 8_000, inverter: true }] } }))];
        const { usuario } = await comProposta();
        expect(caixa("Inverter o sinal da fiscal")).toBeChecked();
        expect(radio("Montante = ICMS ST")).toHaveAccessibleDescription("bate em 8.000 notas, com o sinal trocado");
        await usuario.click(caixa("Inverter o sinal da fiscal"));
        expect(radio("Montante = ICMS ST")).toHaveAccessibleDescription("bate em 1 nota");
        await usuario.click(salvar());
        expect(enviados()[0].valor.inverter).toBe(false);
    });

    it("cancelamento em dúvida: desmarcado, e o valor só é cobrado com a etapa marcada", async () => {
        const cancelamento = { coluna: "canc", titulo: "Canc.", valores: [{ valor: "X", linhas: 1 }, { valor: "Y", linhas: 5 }], cancelado: null };
        respostas = [pronta(proposta({ cancelamento }))];
        const { usuario } = await comProposta();
        expect(caixa("Cancelamento")).not.toBeChecked();
        await usuario.click(caixa("Cancelamento"));
        await usuario.click(salvar());
        expect(campo("Valor que indica a nota cancelada")).toHaveFocus();
        expect(campo("Valor que indica a nota cancelada")).toHaveAccessibleDescription("Escolha o valor.");
        expect(salvarSugestao).not.toHaveBeenCalled();
        await escolher(usuario, "Valor que indica a nota cancelada", "X");
        expect(caixa("Cancelamento")).toHaveAccessibleDescription(/tira 1 linha da conta/);
        await usuario.click(salvar());
        expect(enviados()[0].cancelamento).toEqual({ coluna: "canc", cancelado: "X" });
    });
});

describe("outra coluna de valor", () => {
    it("abre a escolha entre todas, conta a escolhida e a deixa marcada", async () => {
        const contando = adiada();
        respostas = [pronta(EM_DUVIDA), contando.promessa];
        const { usuario } = await comProposta();
        await usuario.click(radio("Outra coluna"));
        await usuario.click(salvar());
        expect(campo("Valor na contábil")).toHaveFocus();
        await usuario.click(campo("Valor na contábil"));
        // Todas as da planilha; a que o app criou, não.
        expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Nota Fiscal", "Período", "Divisão", "Montante", "Empresa", "Sem título, coluna F"]);
        await usuario.click(screen.getByRole("option", { name: "Montante" }));
        expect(comecarBusca).toHaveBeenCalledTimes(1);
        await escolher(usuario, "Valor na fiscal", "Frete");
        expect(buscas()[1]).toEqual({ a: [1, 3], b: [2], chave: CHAVE, valor: ["montante", "frete"] });
        expect(salvar()).toHaveAttribute("aria-disabled", "true");
        expect(screen.queryByText("Escolha a coluna de valor.")).toBeNull();

        await act(async () => contando.responder(resposta(pronta(proposta({ valor: { clara: false, naChave: false, opcoes: [ST, AJUSTADO, FRETE] } })))));
        expect(radio("Montante = Frete")).toBeChecked();
        expect(radio("Montante = Frete")).toHaveAccessibleDescription("não bate em nenhuma nota");
        expect(radio("Montante = Frete")).toHaveFocus();
        expect(screen.queryByRole("combobox", { name: "Valor na fiscal" })).toBeNull();
        await usuario.click(salvar());
        expect(enviados()[0].valor).toEqual({ a: "montante", b: "frete", inverter: false });
    });

    it("sem opção nenhuma, a escolha já vem aberta", async () => {
        respostas = [pronta(proposta({ valor: { clara: false, naChave: false, opcoes: [] } }))];
        const { usuario } = await comProposta();
        expect(screen.getByText("Nenhuma coluna de valor bate. Escolha as duas.")).toBeInTheDocument();
        expect(screen.queryByRole("radio")).toBeNull();
        await usuario.click(salvar());
        expect(campo("Valor na contábil")).toHaveFocus();
        expect(campo("Valor na contábil")).toHaveAccessibleDescription("Escolha a coluna de valor.");
    });

    it("a que já foi contada não pede outra busca", async () => {
        respostas = [pronta(EM_DUVIDA)];
        const { usuario } = await comProposta();
        await usuario.click(radio("Outra coluna"));
        await escolher(usuario, "Valor na contábil", "Montante");
        await escolher(usuario, "Valor na fiscal", "ICMS ST ajustado");
        expect(radio("Montante = ICMS ST ajustado")).toBeChecked();
        expect(comecarBusca).toHaveBeenCalledTimes(1);
    });
});

describe("o valor durante e depois de uma contagem", () => {
    it("a escolhida enquanto conta outra chave vai numa busca nova, e nunca fica sem contagem", async () => {
        const velha = adiada();
        const nova = adiada();
        respostas = [pronta(EM_DUVIDA), velha.promessa, nova.promessa];
        const { usuario } = await comProposta();
        await usuario.click(radio("Outra coluna"));
        await usuario.click(botao("Remover Divisão da chave"));
        await escolher(usuario, "Valor na contábil", "Montante");
        await escolher(usuario, "Valor na fiscal", "ICMS ST ajustado"); // está na lista da chave de antes
        expect(buscas()[2]).toEqual({ a: [1, 3], b: [2], chave: CHAVE.slice(0, 2), valor: ["montante", "icms_st_ajustado"] });
        const semDivisao = { chave: [NOTA, PERIODO] };
        await act(async () => velha.responder(resposta(pronta(proposta({ ...semDivisao, valor: { clara: false, naChave: false, opcoes: [ST] } })))));
        await act(async () => nova.responder(resposta(pronta(proposta({ ...semDivisao, valor: { clara: false, naChave: false, opcoes: [ST, { ...AJUSTADO, batem: 2 }] } })))));
        expect(radio("Montante = ICMS ST ajustado")).toBeChecked();
        expect(radio("Montante = ICMS ST ajustado")).toHaveFocus();
        await usuario.click(salvar());
        expect(enviados()[0].valor.b).toBe("icms_st_ajustado");
    });

    it("se a escolhida não vier na resposta, Salvar diz o que falta", async () => {
        respostas = [pronta(EM_DUVIDA)]; // a segunda resposta também vem sem o frete
        const { usuario } = await comProposta();
        await usuario.click(radio("Outra coluna"));
        await escolher(usuario, "Valor na contábil", "Montante");
        await escolher(usuario, "Valor na fiscal", "Frete");
        await waitFor(() => expect(salvar()).not.toHaveAttribute("aria-disabled"));
        await usuario.click(salvar());
        expect(screen.getByText("Escolha a coluna de valor.")).toBeInTheDocument();
        expect(campo("Valor na fiscal")).toHaveFocus();
    });

    const LIQUIDO = { ...ST, a: "liquido", tituloA: "Líquido" };
    const estorno = (soma: string, titulo: string) => ({ ...proposta().estorno!, soma, titulos: { ...proposta().estorno!.titulos, soma: titulo } });

    it("outra coluna da contábil conta o estorno de novo, com a soma dela", async () => {
        const valor = { clara: false, naChave: false, opcoes: [ST, LIQUIDO] };
        const contando = adiada();
        respostas = [pronta(proposta({ valor })), contando.promessa];
        const { usuario } = await comProposta();
        await usuario.click(radio("Montante = ICMS ST"));
        expect(comecarBusca).toHaveBeenCalledTimes(1); // é a que o estorno já soma
        await usuario.click(radio("Líquido = ICMS ST"));
        expect(buscas()[1]).toEqual({ a: [1, 3], b: [2], chave: CHAVE, valor: ["liquido", "icms_st"] });
        expect(caixa("Estorno")).toHaveAccessibleDescription(/Contando de novo/);
        await act(async () => contando.responder(resposta(pronta(proposta({ valor, estorno: { ...estorno("liquido", "Líquido"), comPar: 2, marcada: true } })))));
        expect(caixa("Estorno")).toHaveAccessibleDescription(/somando Líquido\s*anula 2 documentos/);
        expect(radio("Líquido = ICMS ST")).toBeChecked();
        await usuario.click(salvar());
        expect(enviados()[0].estorno!.soma).toBe("liquido");
    });

    it("sem estorno na proposta, trocar de opção não conta nada", async () => {
        respostas = [pronta(proposta({ estorno: null, valor: { clara: false, naChave: false, opcoes: [ST, LIQUIDO] } }))];
        const { usuario } = await comProposta();
        await usuario.click(radio("Líquido = ICMS ST"));
        expect(comecarBusca).toHaveBeenCalledTimes(1);
    });
});

describe("a chave que contém o valor", () => {
    const AVISO = "A chave contém o valor: bater aqui não prova nada.";
    const comOValor = proposta({ valor: { clara: false, naChave: true, opcoes: [ST, AJUSTADO] } });

    it("nada vem marcado, a tela diz por quê, e ainda dá para escolher e salvar", async () => {
        respostas = [pronta(proposta()), pronta(comOValor)];
        const { usuario } = await comProposta();
        expect(radio("Montante = ICMS ST")).toBeChecked();
        expect(screen.queryByText(AVISO)).toBeNull();
        await escolher(usuario, "3ª coluna da chave, contábil", "Empresa");
        expect(await screen.findByText(AVISO)).toBeInTheDocument();
        expect(screen.getByRole("radiogroup", { name: "Coluna de valor" })).toHaveAccessibleDescription(AVISO);
        for (const opcaoDeValor of screen.getAllByRole("radio")) expect(opcaoDeValor).not.toBeChecked();
        await usuario.click(radio("Montante = ICMS ST"));
        expect(screen.getByText(AVISO)).toBeInTheDocument();
        await usuario.click(salvar());
        expect(enviados()[0].valor.b).toBe("icms_st");
    });

    it("sem opção nenhuma, continua pedindo as duas colunas", () => {
        expect(porQueEscolher(proposta({ valor: { clara: false, naChave: true, opcoes: [] } }))).toBe("Nenhuma coluna de valor bate. Escolha as duas.");
    });
});

describe("mexer na chave", () => {
    it("trocar uma coluna conta de novo, sem perder o valor nem o sinal que a pessoa escolheu", async () => {
        const contando = adiada();
        respostas = [pronta(EM_DUVIDA), contando.promessa];
        const { usuario } = await comProposta();
        await usuario.click(radio("Montante = ICMS ST ajustado"));
        await usuario.click(caixa("Inverter o sinal da fiscal"));
        await escolher(usuario, "3ª coluna da chave, contábil", "Empresa");
        expect(buscas()[1]).toEqual({
            a: [1, 3],
            b: [2],
            chave: [["nota_fiscal", "n__da_nota"], ["per_odo", "per_odo"], ["empresa", "divis_o"]],
            valor: ["montante", "icms_st_ajustado"],
        });
        expect(campo("3ª coluna da chave, contábil")).toHaveTextContent("Empresa");
        expect(campo("3ª coluna da chave, contábil")).toHaveFocus();
        expect(screen.queryByText(/9\.350/)).toBeNull(); // a contagem era de outra chave
        await usuario.click(salvar());
        expect(salvarSugestao).not.toHaveBeenCalled();

        await act(async () =>
            contando.responder(
                resposta(
                    pronta(
                        proposta({
                            chave: [NOTA, PERIODO, { ...DIVISAO, a: "empresa", tituloA: "Empresa" }],
                            contagem: { notasA: 10, emComum: 1, linhasA: 1, linhasB: 1, perdidas: 0 },
                            valor: { clara: false, naChave: false, opcoes: [ST, { ...AJUSTADO, batem: 5, trocado: 1 }] },
                        }),
                    ),
                ),
            ),
        );
        expect(screen.getByText("1 de 10 notas existe nas duas bases")).toBeInTheDocument();
        expect(radio("Montante = ICMS ST ajustado")).toBeChecked();
        expect(radio("Montante = ICMS ST ajustado")).toHaveAccessibleDescription("bate em 1 nota, com o sinal trocado");
        await usuario.click(salvar());
        expect(enviados()[0]).toMatchObject({ chave: [["nota_fiscal", "n__da_nota"], ["per_odo", "per_odo"], ["empresa", "divis_o"]], valor: { b: "icms_st_ajustado", inverter: true } });
    });

    it("tirar uma proteção: a principal não sai, o foco não se perde, e o valor claro é proposto de novo", async () => {
        const { usuario } = await comProposta();
        expect(screen.queryByRole("button", { name: "Remover Nota Fiscal da chave" })).toBeNull();
        await usuario.click(botao("Remover Divisão da chave"));
        expect(buscas()[1]).toEqual({ a: [1, 3], b: [2], chave: CHAVE.slice(0, 2) });
        expect(botao("Acrescentar coluna")).toHaveFocus();
    });

    it("acrescentar: só conta com os dois lados, e não oferece a que já está na chave", async () => {
        const { usuario } = await comProposta();
        await usuario.click(botao("Acrescentar coluna"));
        expect(campo("4ª coluna da chave, contábil")).toHaveFocus();
        await usuario.click(campo("4ª coluna da chave, contábil"));
        expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Montante", "Empresa", "Sem título, coluna F"]);
        await usuario.click(screen.getByRole("option", { name: "Empresa" }));
        await usuario.click(salvar());
        expect(campo("4ª coluna da chave, fiscal")).toHaveFocus();
        expect(campo("4ª coluna da chave, fiscal")).toHaveAccessibleDescription("Escolha a coluna.");
        expect(comecarBusca).toHaveBeenCalledTimes(1);
        await escolher(usuario, "4ª coluna da chave, fiscal", "Empresa");
        expect(buscas()[1].chave).toEqual([...CHAVE, ["empresa", "empresa"]]);
        expect(campo("4ª coluna da chave, fiscal")).toHaveFocus();
    });

    it("a resposta de uma busca velha não passa por cima da nova", async () => {
        const velha = adiada();
        const nova = adiada();
        respostas = [pronta(proposta()), velha.promessa, nova.promessa];
        const { usuario } = await comProposta();
        await usuario.click(botao("Remover Divisão da chave"));
        await usuario.click(botao("Remover Período da chave"));
        expect(buscas()[2].chave).toEqual(CHAVE.slice(0, 1));
        const contagem = (emComum: number) => ({ notasA: 100, emComum, linhasA: 1, linhasB: 1, perdidas: 0 });
        await act(async () => nova.responder(resposta(pronta(proposta({ chave: [NOTA], contagem: contagem(33) })))));
        await act(async () => velha.responder(resposta(pronta(proposta({ chave: [NOTA, PERIODO], contagem: contagem(22) })))));
        expect(screen.getByText("33 de 100 notas existem nas duas bases")).toBeInTheDocument();
    });

    it("o pedido novo espera a resposta do velho: fora de ordem, o velho cancelaria o novo", async () => {
        const { usuario } = await comProposta();
        const criada = adiada();
        vi.mocked(comecarBusca).mockReturnValueOnce(criada.promessa);
        await usuario.click(botao("Remover Divisão da chave"));
        await usuario.click(botao("Remover Período da chave"));
        expect(comecarBusca).toHaveBeenCalledTimes(2);
        await act(async () => criada.responder({ data: { id: "velha" } }));
        expect(comecarBusca).toHaveBeenCalledTimes(3);
        expect(lerBusca).not.toHaveBeenCalledWith("velha");
    });

    it("parou ao contar de novo: a chave da pessoa fica, e procurar de novo a conta", async () => {
        const { usuario } = await comProposta();
        vi.mocked(lerBusca).mockRejectedValueOnce(recusa(404, { error: "Essa busca já não existe." }));
        await usuario.click(botao("Remover Divisão da chave"));
        expect(await screen.findByRole("alert")).toHaveTextContent("A busca parou.");
        expect(salvar()).toHaveAttribute("aria-disabled", "true");
        await usuario.click(botao("Procurar de novo"));
        expect(buscas()[2].chave).toEqual(CHAVE.slice(0, 2));
        await waitFor(() => expect(salvar()).not.toHaveAttribute("aria-disabled"));
    });

    const falhou = (erro: string, codigo: string | null = null) => resposta({ estado: "falhou", etapa: null, proposta: null, erro, codigo });
    const SEM_MEMORIA = "Faltou memória para procurar.";
    const VOLTARAM = "A chave e o valor voltaram ao que o app propôs.";

    it("falhou uma vez: procurar de novo repete com as escolhas da pessoa", async () => {
        respostas = [pronta(EM_DUVIDA)];
        const { usuario } = await comProposta();
        await usuario.click(radio("Montante = ICMS ST ajustado"));
        vi.mocked(lerBusca).mockResolvedValueOnce(falhou(SEM_MEMORIA));
        await usuario.click(botao("Remover Divisão da chave"));
        expect(await screen.findByRole("alert")).toHaveTextContent(SEM_MEMORIA);
        await usuario.click(botao("Procurar de novo"));
        expect(buscas()[2]).toEqual({ a: [1, 3], b: [2], chave: CHAVE.slice(0, 2), valor: ["montante", "icms_st_ajustado"] });
        await waitFor(() => expect(salvar()).not.toHaveAttribute("aria-disabled"));
        expect(radio("Montante = ICMS ST ajustado")).toBeChecked();
        expect(screen.queryByText(VOLTARAM)).toBeNull();
    });

    it("o mesmo pedido falhou duas vezes: do zero, sem perder o nome nem as etapas, e a tela diz o que voltou", async () => {
        const { usuario } = await comProposta();
        await usuario.type(screen.getByRole("textbox", { name: "Nome da regra" }), " 2");
        await usuario.click(caixa("Cancelamento"));
        await usuario.click(caixa("Estorno"));
        vi.mocked(lerBusca).mockResolvedValueOnce(falhou(SEM_MEMORIA)).mockResolvedValueOnce(falhou(SEM_MEMORIA));
        await usuario.click(botao("Remover Divisão da chave"));
        await usuario.click(await screen.findByRole("button", { name: "Procurar de novo" }));
        await usuario.click(await screen.findByRole("button", { name: "Procurar de novo" }));
        expect(buscas()[3]).toEqual({ a: [1, 3], b: [2] });
        expect(await screen.findByRole("textbox", { name: "Nome da regra" })).toHaveValue("Razão × Livro 2");
        expect(campo("3ª coluna da chave, contábil")).toBeInTheDocument();
        expect(caixa("Cancelamento")).not.toBeChecked();
        expect(caixa("Estorno")).toBeChecked();
        expect(screen.getByText(VOLTARAM)).toHaveAttribute("role", "status");
        await usuario.click(caixa("Estorno"));
        expect(screen.queryByText(VOLTARAM)).toBeNull();
    });

    it("a busca do zero também falha uma vez: a seguinte ainda diz o que voltou", async () => {
        const { usuario } = await comProposta();
        const falha = falhou(SEM_MEMORIA);
        vi.mocked(lerBusca).mockResolvedValueOnce(falha).mockResolvedValueOnce(falha).mockResolvedValueOnce(falha);
        await usuario.click(botao("Remover Divisão da chave"));
        for (const pedidas of [3, 4, 5]) {
            await usuario.click(await screen.findByRole("button", { name: "Procurar de novo" }));
            await waitFor(() => expect(buscas()).toHaveLength(pedidas));
        }
        expect(await screen.findByText(VOLTARAM)).toHaveAttribute("role", "status");
        expect(campo("3ª coluna da chave, contábil")).toBeInTheDocument();
    });

    it("falhar com outro pedido não conta como a segunda vez", async () => {
        const { usuario } = await comProposta();
        vi.mocked(lerBusca).mockResolvedValueOnce(falhou(SEM_MEMORIA)).mockResolvedValueOnce(falhou(SEM_MEMORIA));
        await usuario.click(botao("Remover Divisão da chave"));
        await screen.findByRole("alert");
        await usuario.click(botao("Remover Período da chave"));
        await usuario.click(await screen.findByRole("button", { name: "Procurar de novo" }));
        expect(buscas()[3].chave).toEqual(CHAVE.slice(0, 1));
    });

    it("a coluna escolhida saiu da base: a tela lê as colunas de novo", async () => {
        const { usuario } = await comProposta();
        vi.mocked(lerBusca).mockResolvedValueOnce(falhou(SUMIU.error, SUMIU.codigo));
        vi.mocked(getBaseColumns).mockImplementation(async (id) =>
            resposta({ data: id === 1 ? DA_CONTABIL.filter((c) => c.sqlite_name !== "empresa") : DA_FISCAL }),
        );
        await escolher(usuario, "3ª coluna da chave, contábil", "Empresa");
        expect(await screen.findByRole("alert")).toHaveTextContent(SUMIU.error);
        await waitFor(() => expect(campo("3ª coluna da chave, contábil")).toHaveTextContent("Não está mais na base"));
        expect(botao("Procurar de novo")).toBeInTheDocument();
    });
});

describe("salvar", () => {
    const ESTORNO = { ...proposta().estorno!, citados: 3, comPar: 2, marcada: true };

    it("manda as bases da busca, a chave, o valor e só as etapas marcadas; espera quem chama e fecha", async () => {
        respostas = [pronta(proposta({ estorno: ESTORNO }))];
        const usando = adiada();
        const aoSalvar = vi.fn(() => usando.promessa as Promise<void>);
        const { usuario, aoFechar } = await comProposta({ aoSalvar });
        expect(caixa("Estorno")).toHaveAccessibleDescription(/anula 2 documentos, cada um com o seu estorno/);
        await usuario.dblClick(salvar());
        expect(enviados()).toEqual([
            {
                nome: "Razão × Livro",
                bases: { a: { id: 1, leituras: 1 }, b: { id: 2, leituras: 3 } },
                chave: CHAVE,
                valor: { a: "montante", b: "icms_st", inverter: false },
                estorno: { estornoC: "estorno_c_", documento: "n__doc_", soma: "montante" },
                cancelamento: { coluna: "cancelada", cancelado: "S" },
            },
        ]);
        expect(aoSalvar).toHaveBeenCalledWith({ conciliacao: 7, estorno: null, cancelamento: 8 });
        expect(salvar()).toHaveAttribute("aria-disabled", "true");
        expect(aoFechar).not.toHaveBeenCalled();
        await act(async () => usando.responder(undefined));
        await waitFor(() => expect(painel()).toBeNull());
        expect(aoSalvar).toHaveBeenCalledTimes(1);
        expect(cancelarBusca).not.toHaveBeenCalled();
    });

    it("as etapas desmarcadas não vão, e o nome é o da pessoa", async () => {
        respostas = [pronta(proposta({ estorno: ESTORNO }))];
        const { usuario } = await comProposta();
        await usuario.click(caixa("Cancelamento"));
        await usuario.click(caixa("Estorno"));
        const nome = screen.getByRole("textbox", { name: "Nome da regra" });
        await usuario.clear(nome);
        await usuario.click(salvar());
        expect(nome).toHaveFocus();
        expect(nome).toHaveAccessibleDescription("Dê um nome à regra.");
        await usuario.type(nome, " Janeiro ");
        await usuario.click(salvar());
        expect(enviados()).toHaveLength(1);
        expect(enviados()[0].nome).toBe("Janeiro");
        expect(enviados()[0]).not.toHaveProperty("estorno");
        expect(enviados()[0]).not.toHaveProperty("cancelamento");
    });

    it("enquanto salva, o painel não fecha nem muda", async () => {
        const salvando = adiada();
        vi.mocked(salvarSugestao).mockReturnValue(salvando.promessa);
        const { usuario, aoFechar } = await comProposta();
        await usuario.click(salvar());
        await usuario.keyboard("{Escape}");
        await usuario.click(botao("Fechar"));
        await usuario.click(botao("Cancelar"));
        expect(aoFechar).not.toHaveBeenCalled();
        expect(caixa("Cancelamento")).toBeDisabled();
        await act(async () => salvando.falhar(new Error("rede")));
        await usuario.keyboard("{Escape}");
        expect(aoFechar).toHaveBeenCalledTimes(1);
    });

    it("a base mudou: diz, e procura de novo com o que a pessoa escolheu", async () => {
        const mudou = "Uma das bases mudou depois da busca. Procure de novo.";
        vi.mocked(salvarSugestao).mockRejectedValueOnce(recusa(409, { error: mudou, codigo: "BASE_MUDOU" }));
        const { usuario, aoSalvar } = await comProposta();
        await usuario.click(botao("Remover Divisão da chave"));
        await waitFor(() => expect(salvar()).not.toHaveAttribute("aria-disabled"));
        await usuario.click(salvar());
        expect(await screen.findByRole("alert")).toHaveTextContent(mudou);
        expect(aoSalvar).not.toHaveBeenCalled();
        await usuario.click(botao("Procurar de novo"));
        expect(screen.queryByRole("alert")).toBeNull();
        expect(buscas()[2].chave).toEqual(CHAVE.slice(0, 2));
        expect(botao("Cancelar")).toHaveFocus();
        await waitFor(() => expect(getBaseColumns).toHaveBeenCalledTimes(4)); // as colunas também podem ser outras
    });

    it.each([
        ["a base mudou", 409, { error: "Uma das bases mudou depois da busca. Procure de novo.", codigo: "BASE_MUDOU" }],
        ["uma coluna saiu da base", 400, SUMIU],
    ])("%s: só uma busca nova libera Salvar", async (_, status, dados) => {
        const dito = dados.error;
        vi.mocked(salvarSugestao).mockRejectedValueOnce(recusa(status, dados));
        const { usuario } = await comProposta();
        await usuario.click(salvar());
        expect(await screen.findByRole("alert")).toHaveTextContent(dito);
        await waitFor(() => expect(getBaseColumns).toHaveBeenCalledTimes(4));
        await usuario.click(caixa("Cancelamento"));
        expect(screen.getByRole("alert")).toHaveTextContent(dito);
        expect(salvar()).toHaveAttribute("aria-disabled", "true");
        await usuario.click(salvar());
        expect(salvarSugestao).toHaveBeenCalledTimes(1);
        await usuario.click(botao("Procurar de novo"));
        await waitFor(() => expect(salvar()).not.toHaveAttribute("aria-disabled"));
        expect(screen.queryByRole("alert")).toBeNull();
        expect(caixa("Cancelamento")).not.toBeChecked();
    });

    it("o campo que se abre depois de um Salvar recusado ainda não tem erro", async () => {
        respostas = [pronta(EM_DUVIDA)];
        const { usuario } = await comProposta();
        await usuario.click(salvar());
        await usuario.click(botao("Acrescentar coluna"));
        expect(campo("4ª coluna da chave, contábil")).not.toHaveAttribute("aria-invalid");
        expect(screen.getByText("Escolha a coluna de valor.")).toBeInTheDocument();
        await usuario.click(radio("Outra coluna"));
        expect(campo("Valor na contábil")).not.toHaveAttribute("aria-invalid");
        await usuario.click(salvar());
        expect(campo("4ª coluna da chave, contábil")).toHaveAttribute("aria-invalid", "true");
        await usuario.click(botao("Remover a coluna nova"));
        await usuario.click(botao("Acrescentar coluna"));
        expect(campo("4ª coluna da chave, contábil")).not.toHaveAttribute("aria-invalid");
    });

    it("sem resposta: tentar de novo envia as mesmas escolhas", async () => {
        respostas = [pronta(EM_DUVIDA)];
        vi.mocked(salvarSugestao).mockRejectedValueOnce(new Error("rede"));
        const { usuario, aoSalvar } = await comProposta();
        await usuario.click(radio("Montante = ICMS ST ajustado"));
        await usuario.click(salvar());
        expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível salvar a regra. O app não respondeu.");
        await usuario.click(botao("Tentar de novo"));
        await waitFor(() => expect(aoSalvar).toHaveBeenCalledTimes(1));
        expect(enviados()[1]).toEqual(enviados()[0]);
    });

    it("a recusa aparece como o app a disse", async () => {
        vi.mocked(salvarSugestao).mockRejectedValueOnce(recusa(400, { error: "A coluna do cancelamento só tem o valor de cancelada." }));
        const { usuario } = await comProposta();
        await usuario.click(salvar());
        const alerta = await screen.findByRole("alert");
        expect(alerta).toHaveTextContent("A coluna do cancelamento só tem o valor de cancelada.");
        expect(within(alerta).queryByRole("button")).toBeNull();
    });

    it("a etapa que a proposta não traz não é uma escolha: quem chama não a recebe", async () => {
        respostas = [pronta(proposta({ cancelamento: null }))];
        vi.mocked(salvarSugestao).mockResolvedValue(resposta({ conciliacao: 7, estorno: null, cancelamento: null }));
        const aoSalvar = vi.fn(async () => {});
        const { usuario } = await comProposta({ aoSalvar });
        await usuario.click(salvar());
        await waitFor(() => expect(aoSalvar).toHaveBeenCalledTimes(1));
        expect(vi.mocked(aoSalvar).mock.calls).toStrictEqual([[{ conciliacao: 7, estorno: null }]]);
    });

    it("salva, mas quem chama falhou: tentar de novo não cria outra regra", async () => {
        const calado = vi.spyOn(console, "error").mockImplementation(() => {});
        const aoSalvar = vi.fn(async () => {}).mockRejectedValueOnce(new Error("lista"));
        const { usuario, aoFechar } = await comProposta({ aoSalvar });
        await usuario.click(salvar());
        expect(await screen.findByRole("alert")).toHaveTextContent("A regra foi salva, mas não deu para usar nesta conciliação.");
        await usuario.click(botao("Tentar de novo"));
        await waitFor(() => expect(aoFechar).toHaveBeenCalled());
        expect(aoSalvar).toHaveBeenCalledTimes(2);
        expect(salvarSugestao).toHaveBeenCalledTimes(1);
        calado.mockRestore();
    });
});

describe("os textos", () => {
    it("singular e plural", () => {
        const contagem = (emComum: number, notasA: number) => ({ emComum, notasA, linhasA: 0, linhasB: 0, perdidas: 0 });
        expect(provaDaPrincipal(contagem(1, 1))).toBe("1 de 1 nota existe nas duas bases");
        expect(provaDaPrincipal(contagem(0, 5))).toBe("Nenhuma nota existe nas duas bases");
        expect(provaDasProtecoes([["Divisão", "Div."]])).toBe("A segunda coluna evita juntar notas diferentes de mesmo número.");
        expect(provaDasProtecoes([["Período", "Período"]])).toBeNull();
        expect(provaDasProtecoes([])).toBeNull();
        expect(provaDasPerdidas(1, 1)).toBe("1 nota deixa de ter par com a coluna que protege a chave.");
        expect(provaDasPerdidas(1_200, 2)).toBe("1.200 notas deixam de ter par com as colunas que protegem a chave.");
        expect(provaDasPerdidas(0, 2)).toBeNull();
    });

    it("por que o valor não vem marcado", () => {
        const com = (clara: boolean, ...opcoes: OpcaoDeValor[]) => porQueEscolher(proposta({ valor: { clara, naChave: false, opcoes } }));
        expect(com(true, ST, AJUSTADO)).toBeNull();
        expect(com(false, opcao("frete", "Frete", 10))).toBe("A que mais bate não chega à metade das notas em comum. Escolha a certa.");
        expect(com(false, ST, AJUSTADO, { ...FRETE, batem: 3 })).toBe("Mais de uma opção bate em muitas notas. Escolha a certa.");
        expect(com(false, { ...ST, batem: 9_000 }, { ...AJUSTADO, batem: 4_500 })).toBe("Mais de uma opção bate em muitas notas. Escolha a certa.");
        expect(com(false, FRETE)).toBeNull();
    });
});
