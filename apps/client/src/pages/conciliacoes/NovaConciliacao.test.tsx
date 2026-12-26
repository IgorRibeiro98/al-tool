import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { pegarArquivos } from "@/lib/arquivosPendentes";
import { fetchBases, getBaseColumns, getBaseParecida, patchBase, reuseMonetaryFlags } from "@/services/baseService";
import { createConciliacao, fetchConciliacoes, getConciliacao } from "@/services/conciliacaoService";
import { fetchConfigsCancelamento, fetchConfigsConciliacao, fetchConfigsEstorno, fetchConfigsMapeamento } from "@/services/configsService";
import { fetchLicenseStatus } from "@/services/licenseService";
import {
    confirmarNomes,
    conferirNomes,
    fetchRegrasQueServem,
    type ColunaComOutroNome,
    type ConferenciaDeNomes,
    type NomesDaBase,
    type QueServem,
} from "@/services/nomesService";
import { cancelarBusca, comecarBusca, lerBusca, salvarSugestao, type Proposta } from "@/services/sugestaoDeRegraService";
import { PainelFormato } from "../bases/PainelFormato";
import NovaConciliacao from "./NovaConciliacao";
import { naoEDestasBases } from "./sugestao/proposta";
import { esquecerConferencias } from "./useNomes";

vi.mock("@/services/avisosService");
vi.mock("@/services/baseService");
vi.mock("@/services/conciliacaoService");
vi.mock("@/services/configsService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("@/services/nomesService");
vi.mock("@/services/sugestaoDeRegraService");

const base = (id: number, tipo: BaseType, nome: string, periodo: string | null, rowCount: number | null, campos: Partial<Base> = {}): Base => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return { id, tipo, nome, periodo, periodoChave: /^\d{4}$/.test(ano) ? `${ano}-${mes}` : null, tabela_sqlite: `base_${id}`, rowCount, ...campos };
};
const RAZAO_10 = base(1, "CONTABIL", "Razão 223", "10/2025", 865);
const RAZAO_11 = base(2, "CONTABIL", "Razão 223", "11/2025", 1034);
const LIVRO_10 = base(4, "FISCAL", "Livro de Entradas", "10/2025", 840);
const LIVRO_11 = base(5, "FISCAL", "Livro de Entradas", "11/2025", 1024);

const regra = (id: number, nome: string, ativa?: number) => ({ id, nome, ...(ativa == null ? {} : { ativa }) });
const doJob = ({ id, nome, periodo, periodoChave }: Base): BaseDoJob => ({ id, nome: nome!, periodo: periodo!, periodoChave: periodoChave! });
const rodada = (campos: Partial<JobConciliacao> = {}): JobConciliacao => ({
    id: 3,
    nome: "Fechamento de outubro",
    status: "DONE",
    etapas: ["estorno", "conciliacao"],
    config_conciliacao_id: 10,
    config_estorno_id: 20,
    config_cancelamento_id: null,
    config_mapeamento_id: 40,
    bases: { a: [doJob(RAZAO_10)], b: [doJob(LIVRO_10)] },
    ...campos,
});

/** O que o backend de mentira tem agora. As rodadas, da mais nova para a mais antiga. */
let servidor: { bases: Base[]; conciliacao: unknown[]; estorno: unknown[]; cancelamento: unknown[]; mapeamento: unknown[]; rodadas: JobConciliacao[] };
const NENHUMA_SERVE: QueServem = { conciliacao: [], estorno: [], cancelamento: [] };
const NADA_MUDOU: ConferenciaDeNomes = { bases: [], impedimentos: [] };
const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, data: unknown) => Object.assign(new Error("recusado"), { response: { status, data } });

/** Uma resposta que o teste decide quando chega. */
const adiada = () => {
    let responder!: (valor: unknown) => void;
    let falhar!: (erro: unknown) => void;
    const promessa = new Promise<never>((ok, erro) => {
        responder = ok as typeof responder;
        falhar = erro;
    });
    return { promessa, responder, falhar };
};

beforeEach(() => {
    vi.resetAllMocks();
    pegarArquivos();
    servidor = {
        bases: [LIVRO_10, RAZAO_10, LIVRO_11, RAZAO_11],
        conciliacao: [regra(10, "Razão x Livro")],
        estorno: [regra(20, "Estorno por documento", 1)],
        cancelamento: [regra(30, "Notas canceladas", 1)],
        mapeamento: [regra(40, "Entradas para Razão")],
        rodadas: [],
    };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases, total: servidor.bases.length }));
    vi.mocked(fetchConfigsConciliacao).mockImplementation(async () => resposta(servidor.conciliacao));
    vi.mocked(fetchConfigsEstorno).mockImplementation(async () => resposta(servidor.estorno));
    vi.mocked(fetchConfigsCancelamento).mockImplementation(async () => resposta(servidor.cancelamento));
    vi.mocked(fetchConfigsMapeamento).mockImplementation(async () => resposta(servidor.mapeamento));
    vi.mocked(fetchConciliacoes).mockImplementation(async ({ status }) =>
        resposta({ data: servidor.rodadas.filter((r) => !status || r.status === status).slice(0, 1) }),
    );
    vi.mocked(getConciliacao).mockImplementation(async (id) => {
        const job = servidor.rodadas.find((r) => r.id === id);
        if (!job) throw recusa(404, { error: "job not found" });
        return resposta({ job, metrics: null });
    });
    vi.mocked(createConciliacao).mockResolvedValue(resposta({ id: 9 }));
    vi.mocked(conferirNomes).mockResolvedValue(resposta(NADA_MUDOU));
    vi.mocked(fetchRegrasQueServem).mockResolvedValue(resposta(NENHUMA_SERVE));
    vi.mocked(getBaseParecida).mockResolvedValue(resposta({ data: null }));
});
afterEach(() => vi.useRealTimers());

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
const OutraTela = () => (
    <>
        <p>Outra tela</p>
        <Link to="/conciliacoes/new">Nova conciliação</Link>
    </>
);
const endereco = () => screen.getByTestId("endereco").textContent;

const cacheNovo = () => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
function montar(busca = "", cache = cacheNovo()) {
    const tela = render(
        <QueryClientProvider client={cache}>
            <MemoryRouter initialEntries={["/bases", `/conciliacoes/new${busca}`]}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route path="conciliacoes/new" element={<NovaConciliacao />} />
                        <Route path="*" element={<OutraTela />} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { usuario: userEvent.setup(vi.isFakeTimers() ? { advanceTimers: vi.advanceTimersByTime } : {}), cache, sair: tela.unmount };
}
async function abrir(busca = "", cache?: QueryClient) {
    const tela = montar(busca, cache);
    await screen.findByRole("button", { name: "Conciliar" });
    return tela;
}

const contabil = () => screen.getByRole("group", { name: "Contábil" });
const fiscal = () => screen.getByRole("group", { name: "Fiscal" });
const regras = () => screen.getByRole("group", { name: "Regras" });
const opcoes = (lado: HTMLElement) => within(lado).queryAllByRole("checkbox");
const opcao = (lado: HTMLElement, descricao: string | RegExp) => within(lado).getByRole("checkbox", { description: descricao });
const etapa = (nome: string) => within(regras()).getByRole("checkbox", { name: nome });
const escolhaDe = (nome: string) => within(regras()).getByRole("combobox", { name: nome });
const nome = () => screen.getByRole("textbox", { name: "Nome" });
const rodape = () => within(screen.getByRole("contentinfo")).getByRole("status").textContent;
const botao = () => screen.getByRole("button", { name: "Conciliar" });
const pedidos = () => vi.mocked(createConciliacao).mock.calls.map(([p]) => p);
/** O que a pessoa escolheu, sem o que serve só para o app conferir. */
const pedido = (qual = 0) => {
    const { mostrado: _m, identificador: _i, ...escolhido } = pedidos()[qual];
    return escolhido;
};
const escolher = async (usuario: ReturnType<typeof userEvent.setup>, campo: string, opcaoNova: string) => {
    await usuario.click(escolhaDe(campo));
    await usuario.click(await screen.findByRole("option", { name: opcaoNova }));
};

// ---------------------------------------------------------------- o caminho de sempre

it("vindo do mês pendente, está tudo escolhido: conferir o que vai acontecer e conciliar", async () => {
    servidor.bases = [base(1, "CONTABIL", "Razão 223", "10/2025", 865), RAZAO_11, LIVRO_10, LIVRO_11];
    const { usuario, cache } = await abrir("?a=2&b=5");
    cache.setQueryData(["conciliacoes", "lista"], "a de antes");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nova conciliação");
    expect(opcao(contabil(), "11/2025, 1.034 linhas")).toBeChecked();
    expect(opcao(contabil(), "10/2025, 865 linhas")).not.toBeChecked();
    expect(opcao(fiscal(), "11/2025, 1.024 linhas")).toBeChecked();
    expect(nome()).toHaveValue("Razão 223 11/2025");
    expect(rodape()).toBe("Vai cruzar 1.034 linhas contábeis com 1.024 fiscais.");

    await usuario.click(botao());
    await waitFor(() => expect(endereco()).toBe("/"));
    expect(createConciliacao).toHaveBeenCalledTimes(1);
    expect(pedido()).toEqual({
        nome: "Razão 223 11/2025",
        etapas: ["estorno", "cancelamento", "conciliacao"],
        configConciliacaoId: 10,
        configEstornoId: 20,
        configCancelamentoId: 30,
        configMapeamentoId: 40,
        basesContabeis: [2],
        basesFiscais: [5],
    });
    // A lista tem de buscar a rodada nova.
    expect(cache.getQueryState(["conciliacoes", "lista"])?.isInvalidated).toBe(true);
    // E a de bases, saber que há uma em curso: ela pode criar colunas nelas.
    await waitFor(() => expect(fetchBases).toHaveBeenCalledTimes(2));
});

it("duas bases de um lado entram juntas, da mais antiga para a mais nova, e o rodapé soma as linhas", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    expect(screen.queryByText(/entram juntas/)).not.toBeInTheDocument();
    await usuario.click(opcao(contabil(), /^10\/2025/));
    await usuario.click(opcao(fiscal(), /^10\/2025/));
    expect(within(contabil()).getByText("2 bases marcadas entram juntas, como uma só: 10 e 11/2025.")).toBeInTheDocument();
    expect(within(fiscal()).getByText("2 bases marcadas entram juntas, como uma só: 10 e 11/2025.")).toBeInTheDocument();
    expect(rodape()).toBe("Vai cruzar 1.899 linhas contábeis com 1.864 fiscais.");
    await usuario.click(botao());
    expect(pedido()).toMatchObject({ nome: "Razão 223 10 e 11/2025", basesContabeis: [1, 2], basesFiscais: [4, 5] });
});

it("no lado que ninguém usa, as marcadas não entram, nem juntas", async () => {
    const { usuario } = await abrir("?a=2&a=1&b=5&b=4");
    await usuario.click(etapa("Conciliar as duas bases"));
    await usuario.click(etapa("Separar notas canceladas"));
    expect(within(contabil()).getByText(/entram juntas/)).toBeInTheDocument();
    expect(within(fiscal()).queryByText(/entram juntas/)).not.toBeInTheDocument();
});

it("clique duplo em Conciliar envia um pedido", async () => {
    vi.mocked(createConciliacao).mockImplementation(() => new Promise(() => {}));
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.dblClick(botao());
    await usuario.click(botao());
    expect(createConciliacao).toHaveBeenCalledTimes(1);
    // Travado, mas sem perder o foco de quem clicou.
    expect(botao()).toHaveAttribute("aria-disabled", "true");
    expect(botao()).toHaveFocus();
});

it("Cancelar volta para a lista", async () => {
    const { usuario } = await abrir();
    await usuario.click(screen.getByRole("link", { name: "Cancelar" }));
    expect(endereco()).toBe("/");
    expect(createConciliacao).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- bases

it("as bases vêm da mais nova para a mais antiga, e as sem período por último", async () => {
    servidor.bases = [
        base(6, "CONTABIL", "Sem mês", null, 5),
        base(7, "CONTABIL", "Safra", "safra 24", 1),
        RAZAO_10,
        base(8, "CONTABIL", "Razão 223", "01/2026", 3),
        RAZAO_11,
        LIVRO_10,
    ];
    await abrir();
    const descricoes = within(contabil())
        .getAllByRole("checkbox")
        .map((c) => document.getElementById(c.getAttribute("aria-describedby")!)!.textContent);
    expect(descricoes).toEqual(["01/2026, 3 linhas", "11/2025, 1.034 linhas", "10/2025, 865 linhas", "safra 24, 1 linha", "Sem período, 5 linhas"]);
    expect(opcoes(fiscal())).toHaveLength(1);
});

const MUITAS = Array.from({ length: 13 }, (_, i) => base(100 + i, "CONTABIL", `Razão ${i}`, `${String(i + 1).padStart(2, "0")}/20${i > 11 ? 26 : 25}`, 10));

it("com mais de 12 de um lado, dá para procurar, e a marcada não some", async () => {
    MUITAS[12] = base(112, "CONTABIL", "Impostos", "01/2026", 10);
    servidor.bases = [...MUITAS, LIVRO_10];
    const { usuario } = await abrir("?a=100");
    expect(within(fiscal()).queryByRole("searchbox")).not.toBeInTheDocument();
    const campo = within(contabil()).getByRole("searchbox", { name: "Procurar base" });
    await usuario.type(campo, "impostos{Enter}");
    expect(createConciliacao).not.toHaveBeenCalled();
    expect(opcoes(contabil()).map((o) => o.getAttribute("aria-label"))).toEqual(["Impostos", "Razão 0"]);
    await usuario.clear(campo);
    await usuario.type(campo, "nada disso");
    expect(opcoes(contabil())).toHaveLength(1);
    expect(within(contabil()).getByText("Nenhuma outra base com “nada disso”.")).toBeInTheDocument();
});

it("com 12, não há busca", async () => {
    servidor.bases = MUITAS.slice(0, 12);
    await abrir();
    expect(opcoes(contabil())).toHaveLength(12);
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
});

it("a base que está sendo lida pode ser marcada, e os números chegam quando a leitura termina", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.bases = [RAZAO_11, { ...LIVRO_11, tabela_sqlite: null, rowCount: null, ingest_in_progress: true, ingest_status: "RUNNING" }];
    const { usuario } = await abrir("?a=2");
    await usuario.click(opcao(fiscal(), "11/2025. Lendo o arquivo"));
    expect(rodape()).toBe("Vai cruzar as linhas contábeis com as fiscais.");
    servidor.bases = [RAZAO_11, LIVRO_11];
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(rodape()).toBe("Vai cruzar 1.034 linhas contábeis com 1.024 fiscais.");
    expect(opcao(fiscal(), "11/2025, 1.024 linhas")).toBeChecked();
});

it("a que não foi lida ou falhou aparece desabilitada, com o motivo", async () => {
    servidor.bases = [
        { ...RAZAO_10, tabela_sqlite: null, rowCount: null },
        { ...RAZAO_11, tabela_sqlite: null, rowCount: null, ingest_status: "FAILED", ingest_job: { id: 1, base_id: 2, status: "FAILED", erro: "Planilha vazia" } },
        // Falhou ao ler de novo, mas os dados de antes continuam lá.
        { ...LIVRO_10, ingest_status: "FAILED" },
    ];
    await abrir("?a=1");
    expect(opcao(contabil(), /^10\/2025/)).toBeDisabled();
    expect(opcao(contabil(), /^10\/2025/)).not.toBeChecked();
    expect(opcao(contabil(), /ainda não foi lido/)).toBeDisabled();
    expect(opcao(contabil(), /A leitura do arquivo falhou: Planilha vazia/)).toBeDisabled();
    expect(opcao(fiscal(), "10/2025, 840 linhas. A última leitura falhou. Valem os dados de antes.")).toBeEnabled();
});

it("as marcadas ficam no endereço, sem encher o histórico", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(opcao(contabil(), /^10\/2025/));
    expect(endereco()).toBe("/conciliacoes/new?a=2&a=1&b=5");
    await usuario.click(opcao(fiscal(), /^11\/2025/));
    expect(endereco()).toBe("/conciliacoes/new?a=2&a=1&b=");
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    expect(endereco()).toBe("/bases");
});

it.each(["?a=5&b=2", "?a=99&b=abc", "?a=&b=-3&de="])("endereço que não serve abre a tela sem nada marcado: %s", async (busca) => {
    await abrir(busca);
    expect(screen.getAllByRole("checkbox", { name: /Razão|Livro/, checked: false })).toHaveLength(4);
});

it.each([
    ["contábil", "CONTABIL", () => contabil()],
    ["fiscal", "FISCAL", () => fiscal()],
] as const)("importar base %s: clicar ou soltar o arquivo", async (qual, tipo, lado) => {
    const { usuario } = await abrir();
    const area = within(lado()).getByRole("button", { name: `Importar base ${qual}` });
    const arquivo = new File(["x"], "livro.xlsx");
    const soltar = createEvent.drop(area, { dataTransfer: { files: [arquivo], types: ["Files"] } });
    fireEvent(area, soltar);
    expect(endereco()).toBe(`/bases/new?lado=${tipo}`);
    expect(pegarArquivos()).toEqual({ lado: tipo, arquivos: [arquivo] });
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    await usuario.click(await screen.findByRole("button", { name: `Importar base ${qual}` }));
    expect(endereco()).toBe(`/bases/new?lado=${tipo}`);
});

// ---------------------------------------------------------------- o que falta

it("sem base marcada, o erro aparece no lado dela, o foco vai para lá e nada é enviado", async () => {
    const { usuario } = await abrir("?a=2");
    expect(rodape()).toBe("Falta marcar a base fiscal.");
    expect(screen.queryByText("Marque a base fiscal")).not.toBeInTheDocument();
    await usuario.click(botao());
    expect(within(fiscal()).getByText("Marque a base fiscal")).toBeInTheDocument();
    expect(within(contabil()).queryByText("Marque a base contábil")).not.toBeInTheDocument();
    expect(opcoes(fiscal())[0]).toHaveFocus();
    expect(fiscal()).toHaveAccessibleDescription(/Marque a base fiscal/);
    expect(createConciliacao).not.toHaveBeenCalled();

    await usuario.keyboard(" ");
    expect(screen.queryByText("Marque a base fiscal")).not.toBeInTheDocument();
    await usuario.click(botao());
    expect(createConciliacao).toHaveBeenCalledTimes(1);
});

it("faltando dos dois lados, o foco vai para o primeiro", async () => {
    const { usuario } = await abrir();
    await usuario.click(botao());
    expect(within(contabil()).getByText("Marque a base contábil")).toBeInTheDocument();
    expect(within(fiscal()).getByText("Marque a base fiscal")).toBeInTheDocument();
    expect(opcoes(contabil())[0]).toHaveFocus();
});

it("com várias regras e nenhuma conhecida, pede para escolher", async () => {
    servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1), regra(22, "Velha", 0)];
    const { usuario } = await abrir("?a=2&b=5");
    expect(etapa("Marcar estornos")).not.toBeChecked();
    expect(escolhaDe("Regra de estorno")).toBeDisabled();
    await usuario.click(etapa("Marcar estornos"));
    expect(rodape()).toBe("Falta escolher a regra de estorno.");
    await usuario.click(botao());
    expect(within(regras()).getByText("Escolha a regra de estorno")).toBeInTheDocument();
    expect(escolhaDe("Regra de estorno")).toHaveFocus();
    expect(createConciliacao).not.toHaveBeenCalled();

    await usuario.click(escolhaDe("Regra de estorno"));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Por documento", "Por valor"]);
    await usuario.click(screen.getByRole("option", { name: "Por valor" }));
    expect(screen.queryByText("Escolha a regra de estorno")).not.toBeInTheDocument();
    await usuario.click(botao());
    expect(pedido()).toMatchObject({ configEstornoId: 21 });
});

it("com várias regras, vem a da última que terminou", async () => {
    servidor.estorno = [regra(21, "Por valor", 1), regra(20, "Por documento", 1)];
    servidor.rodadas = [rodada({ id: 8, status: "FAILED", config_estorno_id: 21 }), rodada()];
    await abrir();
    expect(etapa("Marcar estornos")).toBeChecked();
    expect(escolhaDe("Regra de estorno")).toHaveTextContent("Por documento");
});

it("a regra que deixa de valer com a tela aberta não vai no pedido", async () => {
    servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1), regra(22, "Por histórico", 1)];
    servidor.rodadas = [rodada()];
    const { usuario, cache } = await abrir("?a=2&b=5");
    const mudou = (chave: string) => act(() => cache.invalidateQueries({ queryKey: [chave] }));
    servidor.estorno = [regra(20, "Por documento", 0), regra(21, "Por valor", 1), regra(22, "Por histórico", 1)];
    await mudou("configsEstorno");
    await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Escolha a regra"));
    expect(rodape()).toBe("Falta escolher a regra de estorno.");
    await usuario.click(botao());
    expect(createConciliacao).not.toHaveBeenCalled();
    expect(escolhaDe("Regra de estorno")).toHaveFocus();

    // Sem nenhuma ativa, a etapa desmarca; sem o mapeamento, fica Nenhum.
    servidor.estorno = [];
    servidor.mapeamento = [];
    await mudou("configsEstorno");
    await mudou("configsMapeamento");
    await waitFor(() => expect(etapa("Marcar estornos")).toBeDisabled());
    expect(etapa("Marcar estornos")).not.toBeChecked();
    await usuario.click(botao());
    expect(pedido()).toMatchObject({ etapas: ["cancelamento", "conciliacao"], configEstornoId: null, configMapeamentoId: null });
});

it("nenhuma etapa marcada: diz o que falta", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    for (const nomeDaEtapa of ["Conciliar as duas bases", "Marcar estornos", "Separar notas canceladas"]) await usuario.click(etapa(nomeDaEtapa));
    expect(rodape()).toBe("Falta marcar o que fazer.");
    await usuario.click(botao());
    expect(within(regras()).getByText("Marque o que fazer")).toBeInTheDocument();
    expect(etapa("Conciliar as duas bases")).toHaveFocus();
    expect(createConciliacao).not.toHaveBeenCalled();
});

it("sem regra ativa de um tipo, a etapa fica desabilitada, diz por quê e leva a criar", async () => {
    servidor.estorno = [regra(20, "Velha", 0)];
    servidor.cancelamento = [];
    const { usuario } = await abrir("?a=2&b=5");
    expect(etapa("Marcar estornos")).toBeDisabled();
    expect(etapa("Marcar estornos")).not.toBeChecked();
    expect(etapa("Marcar estornos")).toHaveAccessibleDescription(/Nenhuma regra de estorno está ativa/);
    expect(screen.queryByText("Velha")).not.toBeInTheDocument();
    expect(etapa("Separar notas canceladas")).toHaveAccessibleDescription(/Ainda não há regra de cancelamento/);
    expect(screen.getByRole("link", { name: "Criar regra de cancelamento" })).toHaveAttribute("href", "/regras/cancelamento/nova");
    await usuario.click(screen.getByRole("link", { name: "Criar regra de estorno" }));
    expect(endereco()).toBe("/regras/estorno/nova");
});

it("quem volta de criar uma regra encontra as bases marcadas e a regra nova escolhida", async () => {
    servidor.estorno = [];
    const { usuario } = await abrir("?a=2");
    await usuario.click(opcao(fiscal(), /^11\/2025/));
    await usuario.click(screen.getByRole("link", { name: "Criar regra de estorno" }));
    servidor.estorno = [regra(25, "Nova", 1)];
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    await screen.findByRole("button", { name: "Conciliar" });
    expect(opcao(contabil(), /^11\/2025/)).toBeChecked();
    expect(opcao(fiscal(), /^11\/2025/)).toBeChecked();
    expect(etapa("Marcar estornos")).toBeChecked();
    expect(escolhaDe("Regra de estorno")).toHaveTextContent("Nova");
});

it("sem bases e sem regras, a tela diz por onde começar", async () => {
    servidor = { bases: [], conciliacao: [], estorno: [], cancelamento: [], mapeamento: [], rodadas: [] };
    const { usuario } = await abrir();
    expect(within(contabil()).getByText("Nenhuma base contábil ainda.")).toBeInTheDocument();
    expect(within(fiscal()).getByRole("button", { name: "Importar base fiscal" })).toBeInTheDocument();
    expect(rodape()).toBe("Falta criar uma regra.");
    await usuario.click(botao());
    expect(screen.getByRole("link", { name: "Criar regra de conciliação" })).toHaveFocus();
    expect(createConciliacao).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------- sair e voltar

const sairEVoltar = async (usuario: ReturnType<typeof userEvent.setup>, sair: () => Promise<void>, enquantoIsso = () => {}) => {
    await sair();
    await screen.findByText("Outra tela");
    enquantoIsso();
    await usuario.click(screen.getByRole("button", { name: "Voltar do navegador" }));
    await screen.findByRole("button", { name: "Conciliar" });
};

it("quem vai corrigir a regra e volta encontra tudo como deixou", async () => {
    servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
    servidor.rodadas = [rodada()];
    recusar(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]));
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(etapa("Marcar estornos"));
    await escolher(usuario, "Regra de conciliação", "Razão x Saídas");
    await usuario.click(screen.getByRole("button", { name: /Mapeamento do Comparativo/ }));
    await escolher(usuario, "Mapeamento do Comparativo", "Nenhum");
    await usuario.clear(nome());
    await usuario.type(nome(), "Meu nome");
    await usuario.click(botao());
    await within(fiscal()).findByText(/A coluna "Nota Fiscal"/);
    await sairEVoltar(usuario, () => usuario.click(screen.getByRole("link", { name: "Corrigir as regras" })));

    expect(etapa("Marcar estornos")).not.toBeChecked();
    expect(nome()).toHaveValue("Meu nome");
    expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Razão x Saídas");
    expect(screen.queryByText(/ficou de fora/)).not.toBeInTheDocument();
    await usuario.click(botao());
    expect(pedido(1)).toEqual({
        nome: "Meu nome",
        etapas: ["cancelamento", "conciliacao"],
        configConciliacaoId: 11,
        configEstornoId: null,
        configCancelamentoId: 30,
        configMapeamentoId: null,
        basesContabeis: [2],
        basesFiscais: [5],
    });
});

it("quem não mexeu em nada também não perde o que a tela mostrava", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    await sairEVoltar(
        usuario,
        () => usuario.click(within(contabil()).getByRole("button", { name: "Importar base contábil" })),
        () => (servidor.estorno = [...servidor.estorno, regra(21, "Outra", 1)]),
    );
    // Com duas regras e nenhuma conciliação feita, uma tela nova deixaria a etapa desmarcada.
    expect(etapa("Marcar estornos")).toBeChecked();
    expect(escolhaDe("Regra de estorno")).toHaveTextContent("Estorno por documento");
    expect(nome()).toHaveValue("Razão 223 11/2025");
    await usuario.click(opcao(contabil(), /^10\/2025/));
    expect(nome()).toHaveValue("Razão 223 10 e 11/2025");
});

it("o que deixou de valer enquanto a pessoa estava fora fica de fora, e a tela diz", async () => {
    const { usuario } = await abrir("?b=5");
    await usuario.click(opcao(contabil(), /^11\/2025/));
    await usuario.click(opcao(contabil(), /^10\/2025/));
    await sairEVoltar(
        usuario,
        () => usuario.click(within(contabil()).getByRole("button", { name: "Importar base contábil" })),
        () => {
            servidor.estorno = [regra(20, "Estorno por documento", 0)];
            servidor.bases = servidor.bases.filter((b) => b.id !== 1);
        },
    );
    expect(screen.getByText("A regra Estorno por documento está inativa e ficou de fora.")).toBeInTheDocument();
    expect(screen.getByText("A base Razão 223, 10/2025 não existe mais e ficou de fora.")).toBeInTheDocument();
    expect(opcao(contabil(), /^11\/2025/)).toBeChecked();
    expect(etapa("Marcar estornos")).not.toBeChecked();
});

it("a repetida excluída no meio do caminho não leva as bases junto", async () => {
    servidor.rodadas = [rodada()];
    const { usuario, cache } = await abrir("?de=3");
    await usuario.click(etapa("Marcar estornos"));
    await sairEVoltar(
        usuario,
        () => usuario.click(within(contabil()).getByRole("button", { name: "Importar base contábil" })),
        () => {
            servidor.rodadas = [];
            cache.clear(); // como quem recarrega a página
        },
    );
    expect(screen.getByText("A conciliação que você quis repetir não existe mais.")).toBeInTheDocument();
    expect(opcao(contabil(), /^10\/2025/)).toBeChecked();
    expect(opcao(fiscal(), /^10\/2025/)).toBeChecked();
    expect(etapa("Marcar estornos")).not.toBeChecked();
    await usuario.click(botao());
    expect(pedido()).toMatchObject({ etapas: ["conciliacao"], basesContabeis: [1], basesFiscais: [4] });
});

it("uma nova conciliação aberta depois começa limpa", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(etapa("Marcar estornos"));
    await usuario.type(nome(), " editado");
    await usuario.click(screen.getByRole("link", { name: "Cancelar" }));
    await usuario.click(screen.getByRole("link", { name: "Nova conciliação" }));
    await screen.findByRole("button", { name: "Conciliar" });
    expect(etapa("Marcar estornos")).toBeChecked();
    expect(nome()).toHaveValue("");
    expect(screen.getAllByRole("checkbox", { name: /Razão|Livro/, checked: false })).toHaveLength(4);
});

// ---------------------------------------------------------------- lado que ninguém usa

it("só com estornos, o fiscal apaga, diz por quê, guarda a marca e não a envia", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(etapa("Conciliar as duas bases"));
    await usuario.click(etapa("Separar notas canceladas"));
    expect(screen.getByText("Só marcar estornos não usa a base fiscal.")).toBeInTheDocument();
    expect(opcao(fiscal(), /^11\/2025/)).toBeDisabled();
    expect(opcao(fiscal(), /^11\/2025/)).toBeChecked();
    expect(within(fiscal()).getByRole("button", { name: "Importar base fiscal" })).toBeDisabled();
    expect(opcao(contabil(), /^11\/2025/)).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Mapeamento do Comparativo/ })).not.toBeInTheDocument();
    expect(rodape()).toBe("Vai marcar estornos em 1.034 linhas contábeis.");
    await usuario.click(botao());
    expect(pedido()).toEqual({
        nome: "Razão 223 11/2025",
        etapas: ["estorno"],
        configConciliacaoId: null,
        configEstornoId: 20,
        configCancelamentoId: null,
        configMapeamentoId: null,
        basesContabeis: [2],
        basesFiscais: [],
    });
});

it("só com canceladas, é o contábil que apaga, e o nome vem das fiscais", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(etapa("Conciliar as duas bases"));
    await usuario.click(etapa("Marcar estornos"));
    expect(screen.getByText("Só separar notas canceladas não usa a base contábil.")).toBeInTheDocument();
    expect(nome()).toHaveValue("Livro de Entradas 11/2025");
    expect(rodape()).toBe("Vai separar notas canceladas em 1.024 linhas fiscais.");
    await usuario.click(etapa("Marcar estornos"));
    expect(screen.queryByText(/não usa a base/)).not.toBeInTheDocument();
    expect(opcao(contabil(), /^11\/2025/)).toBeChecked();
});

// ---------------------------------------------------------------- mapeamento

it("o mapeamento vem recolhido, com a escolha à vista, e Nenhum é sempre possível", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    const abre = screen.getByRole("button", { name: /Mapeamento do Comparativo/ });
    expect(abre).toHaveAttribute("aria-expanded", "false");
    expect(abre).toHaveTextContent("Entradas para Razão");
    expect(within(regras()).queryByRole("combobox", { name: "Mapeamento do Comparativo" })).not.toBeInTheDocument();
    await usuario.click(abre);
    await escolher(usuario, "Mapeamento do Comparativo", "Nenhum");
    expect(abre).toHaveTextContent("Nenhum");
    await usuario.click(botao());
    expect(pedido()).toMatchObject({ configMapeamentoId: null });
});

it("sem mapeamento nenhum, leva a criar", async () => {
    servidor.mapeamento = [];
    const { usuario } = await abrir();
    const abre = screen.getByRole("button", { name: /Mapeamento do Comparativo/ });
    expect(abre).toHaveTextContent("Nenhum");
    await usuario.click(abre);
    expect(screen.getByRole("link", { name: "Criar mapeamento" })).toHaveAttribute("href", "/regras/mapeamento/nova");
});

// ---------------------------------------------------------------- nome

it("o nome segue as bases até ser editado, e vazio volta a seguir", async () => {
    const { usuario } = await abrir("?a=2");
    expect(nome()).toHaveValue("Razão 223 11/2025");
    await usuario.clear(nome());
    await usuario.type(nome(), "Fechamento");
    await usuario.click(opcao(contabil(), /^10\/2025/));
    expect(nome()).toHaveValue("Fechamento");

    await usuario.clear(nome());
    expect(nome()).toHaveValue("");
    await usuario.tab();
    expect(nome()).toHaveValue("Razão 223 10 e 11/2025");
    await usuario.click(opcao(contabil(), /^10\/2025/));
    expect(nome()).toHaveValue("Razão 223 11/2025");
});

it("Enter com o nome vazio envia o sugerido", async () => {
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.clear(nome());
    await usuario.keyboard("  {Enter}");
    expect(pedido()).toMatchObject({ nome: "Razão 223 11/2025" });
});

// ---------------------------------------------------------------- rodar de novo

it("rodar de novo repete bases, regras, etapas e nome", async () => {
    servidor.rodadas = [rodada({ bases: { a: [doJob(RAZAO_10), doJob(RAZAO_11)], b: [doJob(LIVRO_10)] } })];
    const { usuario } = await abrir("?de=3");
    expect(nome()).toHaveValue("Fechamento de outubro");
    expect(etapa("Separar notas canceladas")).not.toBeChecked();
    expect(rodape()).toBe("Vai cruzar 1.899 linhas contábeis com 840 fiscais.");
    expect(screen.queryByText(/ficou de fora/)).not.toBeInTheDocument();
    await usuario.click(botao());
    expect(pedido()).toEqual({
        nome: "Fechamento de outubro",
        etapas: ["estorno", "conciliacao"],
        configConciliacaoId: 10,
        configEstornoId: 20,
        configCancelamentoId: null,
        configMapeamentoId: 40,
        basesContabeis: [1, 2],
        basesFiscais: [4],
    });
});

it("o que não vale mais fica de fora, e a tela diz o quê", async () => {
    servidor.rodadas = [rodada({ nome: "Razão 223 10/2025" })];
    servidor.estorno = [regra(20, "Estorno por documento", 0)];
    servidor.bases = [RAZAO_10, RAZAO_11, LIVRO_11];
    const { usuario } = await abrir("?de=3");
    expect(screen.getByText("A regra Estorno por documento está inativa e ficou de fora.")).toBeInTheDocument();
    expect(screen.getByText("A base Livro de Entradas, 10/2025 não existe mais e ficou de fora.")).toBeInTheDocument();
    expect(etapa("Marcar estornos")).not.toBeChecked();
    // O nome era o sugerido: continua seguindo as bases.
    await usuario.click(opcao(contabil(), /^11\/2025/));
    expect(nome()).toHaveValue("Razão 223 10 e 11/2025");
    expect(endereco()).toBe("/conciliacoes/new?de=3&a=1&a=2&b=");
});

it("a base excluída não leva junto a que ainda existe", async () => {
    servidor.rodadas = [rodada({ status: "FAILED", basesExcluidas: { a: [77], b: [] } })];
    await abrir("?de=3");
    expect(opcao(contabil(), /^10\/2025/)).toBeChecked();
    expect(screen.getByText("Uma base contábil não existe mais e ficou de fora.")).toBeInTheDocument();
});

it("muitas bases excluídas ocupam uma linha, e os nomes estão ao alcance", async () => {
    const sumiram = Array.from({ length: 11 }, (_, i) => ({ id: 70 + i, nome: `Razão antigo ${i + 1}`, periodo: "09/2025", periodoChave: "2025-09" }));
    servidor.rodadas = [rodada({ bases: { a: [doJob(RAZAO_10), ...sumiram], b: [doJob(LIVRO_10)] }, basesExcluidas: { a: sumiram.map((b) => b.id), b: [] } })];
    const { usuario } = await abrir("?de=3");
    expect(screen.getAllByText(/fic(ou|aram) de fora/)).toHaveLength(1);
    const aviso = screen.getByText(/^11 bases contábeis não existem mais e ficaram de fora: Razão antigo 1, 09\/2025; .*Razão antigo 11, 09\/2025\.$/);
    expect(aviso).toBeInTheDocument();
    const ver = screen.getByRole("button", { name: "Ver todas" });
    expect(ver).toHaveAttribute("aria-expanded", "false");
    await usuario.click(ver);
    expect(screen.getByRole("button", { name: "Recolher" })).toHaveAttribute("aria-expanded", "true");
});

it.each(["99", "abc"])("a conciliação a repetir não existe (%s): a tela abre como nova e avisa", async (de) => {
    await abrir(`?de=${de}`);
    expect(screen.getByText("A conciliação que você quis repetir não existe mais.")).toBeInTheDocument();
    expect(etapa("Conciliar as duas bases")).toBeChecked();
});

// ---------------------------------------------------------------- recusas

const falta = (daBase: Base, coluna: string, regras: EtapaConciliacao[]) => {
    const rotulo = `${daBase.nome}, ${daBase.periodo}`;
    return {
        lado: daBase.tipo === "CONTABIL" ? "a" : "b",
        coluna,
        base: rotulo,
        baseId: daBase.id,
        regras,
        mensagem: `A coluna "${coluna}" (para alguma coisa) não existe na base "${rotulo}".`,
    };
};
/** Como o app responde: a coluna e a base só estão em `faltas`. */
const recusaPor = (...faltas: Array<ReturnType<typeof falta>>) => recusa(400, { error: "A configuração não serve para estas bases.", faltas });
const recusar = (...faltas: Array<ReturnType<typeof falta>>) => vi.mocked(createConciliacao).mockRejectedValueOnce(recusaPor(...faltas));

it("coluna que falta aparece junto da base, do lado certo, com o caminho para a regra", async () => {
    recusar(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]));
    const { usuario } = await abrir("?a=2&b=5&b=4");
    await usuario.click(botao());
    const recado = await within(fiscal()).findByText(/A coluna "Nota Fiscal"/);
    expect(within(contabil()).queryByText(/Nota Fiscal/)).not.toBeInTheDocument();
    expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus();
    expect(opcao(fiscal(), /^11\/2025/)).toHaveAccessibleDescription(/A coluna "Nota Fiscal"/);
    expect(opcao(fiscal(), /^10\/2025/)).not.toHaveAccessibleDescription(/Nota Fiscal/);
    expect(within(fiscal()).getByRole("link", { name: "Corrigir as regras" })).toHaveAttribute("href", "/regras/conciliacao/10");
    // Só isto: a recusa não se repete em cima do rodapé.
    expect(screen.queryByText(/A conciliação não começou/)).not.toBeInTheDocument();
    expect(endereco()).toContain("/conciliacoes/new");

    // Mexer na outra base não resolve; tirar a base da coluna que falta, sim.
    await usuario.click(opcao(fiscal(), /^10\/2025/));
    expect(recado).toBeInTheDocument();
    await usuario.click(opcao(fiscal(), /^11\/2025/));
    expect(screen.queryByText(/Nota Fiscal/)).not.toBeInTheDocument();
    await usuario.click(opcao(fiscal(), /^11\/2025/));
    expect(screen.queryByText(/Nota Fiscal/)).not.toBeInTheDocument();
});

it("coluna de mais de uma regra tem um caminho para cada uma, e sai quando nenhuma delas é a mesma", async () => {
    servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1)];
    servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
    servidor.rodadas = [rodada()];
    recusar(falta(RAZAO_11, "Documento", ["conciliacao", "estorno"]), falta(LIVRO_11, "Situação", ["cancelamento"]));
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(etapa("Separar notas canceladas"));
    await usuario.click(etapa("Separar notas canceladas"));
    await usuario.click(botao());
    await within(contabil()).findByText(/A coluna "Documento"/);
    const caminhos = (lado: HTMLElement) =>
        within(lado).getAllByRole("link", { name: /Corrigir/ }).map((l) => [l.textContent, l.getAttribute("href")]);
    expect(caminhos(contabil())).toEqual([
        ["Corrigir a regra de conciliação", "/regras/conciliacao/10"],
        ["Corrigir a regra de estorno", "/regras/estorno/20"],
    ]);
    expect(caminhos(fiscal())).toEqual([["Corrigir as regras", "/regras/cancelamento/30"]]);

    // A de conciliação continua pedindo a coluna.
    await escolher(usuario, "Regra de estorno", "Por valor");
    expect(caminhos(contabil())).toEqual([["Corrigir as regras", "/regras/conciliacao/10"]]);
    await escolher(usuario, "Regra de conciliação", "Razão x Saídas");
    expect(screen.queryByText(/A coluna "Documento"/)).not.toBeInTheDocument();
    await usuario.click(etapa("Separar notas canceladas"));
    expect(screen.queryByText(/A coluna "Situação"/)).not.toBeInTheDocument();
});

it("com duas bases de mesmo nome e período, o erro fica na que não tem a coluna", async () => {
    const gemea = base(7, "FISCAL", "Livro de Entradas", "11/2025", 9);
    servidor.bases = [RAZAO_11, LIVRO_11, gemea];
    recusar(falta(gemea, "Nota Fiscal", ["conciliacao"]));
    const { usuario } = await abrir("?a=2&b=5&b=7");
    await usuario.click(botao());
    await within(fiscal()).findByText(/A coluna "Nota Fiscal"/);
    expect(opcao(fiscal(), /9 linhas/)).toHaveAccessibleDescription(/A coluna "Nota Fiscal"/);
    expect(opcao(fiscal(), /1.024 linhas/)).not.toHaveAccessibleDescription(/Nota Fiscal/);
    expect(opcao(fiscal(), /9 linhas/)).toHaveFocus();
});

it("falta de uma base que não está mais na lista aparece no lado dela", async () => {
    recusar(falta(base(99, "FISCAL", "Livro que sumiu", "11/2025", 1), "Situação", ["cancelamento"]));
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(botao());
    expect(await within(fiscal()).findByText(/A coluna "Situação"/)).toBeInTheDocument();
    expect(within(fiscal()).getByRole("link", { name: "Corrigir as regras" })).toHaveFocus();
});

it("outra recusa aparece em cima do rodapé, com o motivo, e nada do que foi preenchido se perde", async () => {
    vi.mocked(createConciliacao).mockRejectedValueOnce(recusa(400, { error: "A configuração de estorno escolhida não existe mais." }));
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.clear(nome());
    await usuario.type(nome(), "Meu nome");
    await usuario.click(botao());
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "A conciliação não começou. A configuração de estorno escolhida não existe mais.",
    );
    expect(nome()).toHaveValue("Meu nome");
    expect(opcao(contabil(), /^11\/2025/)).toBeChecked();
    expect(botao()).toHaveAttribute("aria-disabled", "false");

    await usuario.click(botao());
    await waitFor(() => expect(endereco()).toBe("/"));
    expect(createConciliacao).toHaveBeenCalledTimes(2);
});

it("sem resposta do app, diz isso; mudar alguma coisa tira o recado", async () => {
    vi.mocked(createConciliacao).mockRejectedValueOnce(new Error("Network Error"));
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(botao());
    const recado = await screen.findByRole("alert");
    expect(recado).toHaveTextContent(
        "Não dá para saber se a conciliação começou. O app não respondeu. Veja em Conciliações ou tente de novo: a mesma conciliação não é criada duas vezes.",
    );
    expect(within(recado).getByRole("link", { name: "Conciliações" })).toHaveAttribute("href", "/");
    await usuario.click(opcao(contabil(), /^10\/2025/));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("tentar de novo o que ficou sem resposta é o mesmo pedido, também depois de mudar e voltar atrás, e outro pedido é outro", async () => {
    vi.mocked(createConciliacao).mockRejectedValue(new Error("Network Error"));
    const { usuario } = await abrir("?a=2&b=5");
    const conciliar = async () => {
        const antes = pedidos().length;
        await usuario.click(botao());
        await waitFor(() => expect(pedidos()).toHaveLength(antes + 1));
        await screen.findByRole("alert");
    };
    await conciliar();
    await conciliar();
    await usuario.click(etapa("Separar notas canceladas"));
    await conciliar();
    await usuario.click(etapa("Separar notas canceladas"));
    await conciliar();
    const [a, b, c, d] = pedidos().map((p) => p.identificador);
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    expect(d).toBe(a);
});

describe("depois de uma resposta que se perdeu, tentar de novo", () => {
    /** Os identificadores de antes e de depois de a tela mostrar o que `mudar` deixa. */
    const antesEDepois = async (mudar: () => void) => {
        servidor.bases = [{ ...RAZAO_11, leituras: 1 }, { ...LIVRO_11, leituras: 1 }];
        servidor.conciliacao = [{ ...regra(10, "Razão x Livro"), chaves_contabil: { CHAVE_1: ["nota"] }, keys: [{ key_identifier: "CHAVE_1", usos: 1 }], usos: 1, updated_at: "1" }];
        servidor.estorno = [{ ...regra(20, "Estorno por documento", 1), coluna_a: "doc" }];
        vi.mocked(createConciliacao).mockRejectedValue(new Error("Network Error"));
        const { usuario, cache } = await abrir("?a=2&b=5");
        await usuario.click(botao());
        await screen.findByRole("alert");
        mudar();
        await act(() => cache.invalidateQueries());
        await usuario.click(botao());
        await waitFor(() => expect(pedidos()).toHaveLength(2));
        return pedidos().map((p) => p.identificador);
    };
    const muda = (qual: "conciliacao" | "estorno" | "mapeamento", campos: object) => () => {
        servidor[qual] = servidor[qual].map((r) => ({ ...(r as object), ...campos }));
    };

    it.each<[string, () => void]>([
        ["uma base foi lida de novo", () => (servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, leituras: 2 } : b)))],
        ["uma base está sendo lida", () => (servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, ingest_status: "RUNNING", ingest_in_progress: true } : b)))],
        ["o período de uma base mudou", () => (servidor.bases = servidor.bases.map((b) => (b.id === 5 ? { ...b, periodo: "12/2025", periodoChave: "2025-12" } : b)))],
        ["as colunas de uma chave mudaram", muda("conciliacao", { chaves_contabil: { CHAVE_1: ["doc"] } })],
        ["a diferença aceita mudou", muda("conciliacao", { limite_diferenca_imaterial: 5 })],
        ["a ordem das chaves mudou", muda("conciliacao", { keys: [{ key_identifier: "CHAVE_2" }, { key_identifier: "CHAVE_1" }] })],
        ["uma coluna do estorno mudou", muda("estorno", { coluna_a: "numero" })],
        ["os pares do mapeamento mudaram", muda("mapeamento", { mapeamentos: [{ coluna_contabil: "a", coluna_fiscal: "b" }] })],
    ])("é outro pedido se %s", async (_, mudar) => {
        const [antes, depois] = await antesEDepois(mudar);
        expect(antes).toBeTruthy();
        expect(depois).toBeTruthy();
        expect(depois).not.toBe(antes);
    });

    it("é o mesmo pedido se só mudou o que muda sozinho", async () => {
        const [antes, depois] = await antesEDepois(() => {
            muda("conciliacao", { usos: 2, usos_sem_copia: 1, updated_at: "2", keys: [{ key_identifier: "CHAVE_1", usos: 2 }] })();
            muda("estorno", { usos: 9, updated_at: "2" })();
            servidor.bases = servidor.bases.map((b) => ({ ...b, updated_at: "2", versao: 7, pode_mudar: true }));
        });
        expect(depois).toBe(antes);
    });
});

it("o pedido diz as regras e as bases como a tela as mostrou, só as que vão ser usadas", async () => {
    servidor.bases = [{ ...RAZAO_11, leituras: 2 }, { ...LIVRO_11, leituras: 1, ingest_status: "RUNNING", ingest_in_progress: true }];
    const { usuario } = await abrir("?a=2&b=5");
    await usuario.click(etapa("Separar notas canceladas"));
    await usuario.click(botao());
    await waitFor(() => expect(createConciliacao).toHaveBeenCalled());
    expect(pedidos()[0].mostrado).toEqual({
        regras: { conciliacao: servidor.conciliacao[0], estorno: servidor.estorno[0], mapeamento: servidor.mapeamento[0] },
        bases: [
            { id: 2, nome: "Razão 223", periodo: "11/2025", leituras: 2 },
            // Sendo lida, a tela já diz que os dados vão mudar.
            { id: 5, nome: "Livro de Entradas", periodo: "11/2025" },
        ],
    });
});

it("se algo mudou em outra janela, a tela diz o quê, mostra como está agora, e tentar de novo vai com isso", async () => {
    const error = 'A regra de estorno "Estorno por documento" mudou em Regras: as colunas. Confira e concilie de novo.';
    vi.mocked(createConciliacao).mockRejectedValueOnce(recusa(409, { error, codigo: "TELA_ATRASADA" }));
    const { usuario } = await abrir("?a=2&b=5");
    servidor.estorno = [{ ...regra(20, "Estorno por número", 1), coluna_a: "numero" }];
    servidor.bases = [{ ...RAZAO_11, rowCount: 77 }, LIVRO_11];
    await usuario.click(botao());
    expect(await screen.findByRole("alert")).toHaveTextContent(`A conciliação não começou. ${error}`);
    await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Estorno por número"));
    expect(opcao(contabil(), /77 linhas/)).toBeChecked();
    await usuario.click(botao());
    await waitFor(() => expect(endereco()).toBe("/"));
    expect(pedidos()[1].mostrado?.regras.estorno).toMatchObject({ coluna_a: "numero" });
});

it("se não deu para carregar, diz por quê e tenta de novo", async () => {
    vi.mocked(fetchConfigsEstorno).mockRejectedValueOnce(recusa(500, { error: "Banco ocupado" }));
    const { usuario } = montar("?a=2&b=5");
    expect(await screen.findByRole("alert")).toHaveTextContent("Banco ocupado");
    expect(screen.queryByRole("button", { name: "Conciliar" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Conciliar" })).toBeInTheDocument();
    expect(opcao(contabil(), /^11\/2025/)).toBeChecked();
});

it("tudo pelo teclado: marcar, escolher e enviar", async () => {
    const { usuario } = await abrir("?a=2");
    act(() => opcoes(fiscal())[0].focus());
    await usuario.keyboard(" ");
    expect(opcoes(fiscal())[0]).toBeChecked();
    act(() => nome().focus());
    await usuario.keyboard("{Enter}");
    await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
});

// ---------------------------------------------------------------- colunas com outro nome

const PERIODO: ColunaComOutroNome = {
    coluna: "periodo",
    titulo: "Periodo",
    papel: "chave",
    regras: ["conciliacao"],
    dinheiro: false,
    situacao: "reconhecida",
    usar: "per_odo",
    tituloUsar: "Período",
    sugestoes: [],
};
const VALOR: ColunaComOutroNome = {
    coluna: "vl_icms_st",
    titulo: "VL_ICMS_ST",
    papel: "valor",
    regras: ["conciliacao"],
    dinheiro: true,
    situacao: "escolher",
    usar: null,
    tituloUsar: null,
    sugestoes: [{ coluna: "valor_do_icms_st", titulo: "Valor do ICMS ST", exemplos: ["120,50", "0,00", "87,10"] }],
};
const nomesDe = (b: Base, colunas = [PERIODO, VALOR]): NomesDaBase => ({ lado: b.tipo === "CONTABIL" ? "a" : "b", baseId: b.id, base: `${b.nome}, ${b.periodo}`, colunas });
const NOMES: ConferenciaDeNomes = { bases: [nomesDe(LIVRO_11)], impedimentos: [] };
const DUAS_COLUNAS = "2 colunas mudaram de nome nesta base";
const NAS_DUAS_BASES = "2 colunas mudaram de nome em Livro de Entradas, 11/2025 e Livro de Entradas, 10/2025";

const painelDosNomes = (titulo = DUAS_COLUNAS) => within(fiscal()).findByRole("group", { name: titulo });
const semPainel = () => expect(screen.queryByRole("group", { name: /de nome/ })).not.toBeInTheDocument();
const campoDe = (painel: HTMLElement, titulo: string) => within(painel).getByRole("combobox", { name: titulo });
const usarELembrar = (painel: HTMLElement) => within(painel).getByRole("button", { name: "Usar e lembrar" });
const escolherColuna = async (usuario: ReturnType<typeof userEvent.setup>, painel: HTMLElement, titulo: string, nova: string) => {
    await usuario.click(campoDe(painel, titulo));
    await usuario.click(await screen.findByRole("option", { name: nova }));
};

/** Busca de novo e espera a tela mudar: o cache avisa num `setTimeout`. */
const recarregar = (cache: QueryClient, chave: string) =>
    act(async () => {
        await cache.invalidateQueries({ queryKey: [chave] });
        await new Promise((r) => setTimeout(r));
    });

describe("colunas com outro nome", () => {
    beforeEach(() => {
        vi.mocked(conferirNomes).mockResolvedValue(resposta(NOMES));
        vi.mocked(confirmarNomes).mockResolvedValue(resposta(NADA_MUDOU));
        const colunas = [
            { col_index: 0, letra: "A", excel_name: "Período", sqlite_name: "per_odo" },
            { col_index: 1, letra: "B", excel_name: "Valor do ICMS ST", sqlite_name: "valor_do_icms_st" },
            { col_index: 2, letra: "C", excel_name: "Observação", sqlite_name: "observa_o" },
            { col_index: 3, letra: null, excel_name: "ABS de Valor", sqlite_name: "abs_valor_do_icms_st" },
        ];
        vi.mocked(getBaseColumns).mockResolvedValue(resposta({ data: colunas }));
    });

    it("pergunta embaixo da base, sem esperar o Conciliar, e nada a escolher vem marcado", async () => {
        await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        expect(campoDe(painel, "Periodo")).toHaveTextContent("Período");
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Escolha a coluna de valor");
        expect(within(painel).getByText("dinheiro")).toBeInTheDocument();
        expect(painel.closest("li")).toBe(opcao(fiscal(), /^11\/2025/).closest("li"));
        expect(opcao(fiscal(), /^11\/2025/)).toHaveAccessibleDescription(/2 colunas mudaram de nome/);
        expect(createConciliacao).not.toHaveBeenCalled();
    });

    it("sem base de um lado, ainda não pergunta", async () => {
        const { usuario } = await abrir("?a=2");
        expect(conferirNomes).not.toHaveBeenCalled();
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await painelDosNomes();
        await usuario.click(opcao(contabil(), /^11\/2025/));
        semPainel();
    });

    it("Conciliar com nome por conferir não envia e leva ao campo vazio", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await usuario.click(botao());
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveFocus();
        expect(createConciliacao).not.toHaveBeenCalled();

        // Sem campo vazio, o que falta é gravar.
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(botao());
        expect(usarELembrar(painel)).toHaveFocus();
        expect(createConciliacao).not.toHaveBeenCalled();
    });

    it("Usar e lembrar grava as duas de uma vez, e só com todas preenchidas", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await usuario.click(usarELembrar(painel));
        expect(within(painel).getByText("Escolha a coluna.")).toBeInTheDocument();
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveFocus();
        expect(campoDe(painel, "VL_ICMS_ST")).toBeInvalid();
        expect(confirmarNomes).not.toHaveBeenCalled();

        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        expect(within(painel).queryByText("Escolha a coluna.")).not.toBeInTheDocument();
        await usuario.click(usarELembrar(painel));
        await waitFor(semPainel);
        expect(confirmarNomes).toHaveBeenCalledTimes(1);
        expect(vi.mocked(confirmarNomes).mock.lastCall![0]).toMatchObject({
            configConciliacaoId: 10,
            basesFiscais: [5],
            mostrado: { bases: [{ id: 2 }, { id: 5 }] },
            confirmadas: [
                { baseId: 5, coluna: "periodo", usar: "per_odo" },
                { baseId: 5, coluna: "vl_icms_st", usar: "valor_do_icms_st" },
            ],
        });
        // O botão que tinha o foco sumiu.
        expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus();
        await usuario.click(botao());
        await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
    });

    it("a reconhecida também pode ser trocada", async () => {
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [PERIODO])] }));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes("1 coluna mudou de nome nesta base");
        await escolherColuna(usuario, painel, "Periodo", "Observação");
        expect(campoDe(painel, "Periodo")).toHaveTextContent("Observação");
        await usuario.click(usarELembrar(painel));
        expect(vi.mocked(confirmarNomes).mock.lastCall![0].confirmadas).toEqual([{ baseId: 5, coluna: "periodo", usar: "observa_o" }]);
    });

    describe("sem título na regra", () => {
        const COL_3: ColunaComOutroNome = {
            ...PERIODO,
            coluna: "col_3",
            titulo: "Sem título, coluna D",
            papel: "valor",
            dinheiro: true,
            semTitulo: true,
            usar: "col_3",
            tituloUsar: "Sem título, coluna D",
        };
        const CONFERIR = "1 coluna para conferir nesta base";
        const abrirCom = async (coluna: ColunaComOutroNome) => {
            vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [coluna])] }));
            const colunas = [
                { col_index: 0, letra: "C", excel_name: "", sqlite_name: "col_2" },
                { col_index: 1, letra: "D", excel_name: "", sqlite_name: "col_3" },
                { col_index: 2, letra: "E", excel_name: "Total", sqlite_name: "total" },
            ];
            vi.mocked(getBaseColumns).mockResolvedValue(resposta({ data: colunas }));
            return abrir("?a=2&b=5");
        };
        const dizAColuna = (painel: HTMLElement, letra: string) =>
            waitFor(() =>
                expect(campoDe(painel, COL_3.titulo)).toHaveAccessibleDescription(
                    `dinheiro Na regra, esta coluna não tem título. Confira se nesta base ela é a coluna ${letra} da planilha.`,
                ),
            );

        it.each([
            ["a de mesmo nome", "col_3", "D"],
            ["a do mesmo lugar", "col_2", "C"],
        ])("%s vem preenchida, com a letra, e espera a confirmação", async (_, usar, letra) => {
            const { usuario } = await abrirCom({ ...COL_3, usar, tituloUsar: `Sem título, coluna ${letra}` });
            const painel = await painelDosNomes(CONFERIR);
            expect(campoDe(painel, COL_3.titulo)).toHaveTextContent(`Sem título, coluna ${letra}`);
            await dizAColuna(painel, letra);
            await usuario.click(botao());
            expect(createConciliacao).not.toHaveBeenCalled();

            await usuario.click(usarELembrar(painel));
            expect(vi.mocked(confirmarNomes).mock.lastCall![0].confirmadas).toEqual([{ baseId: 5, coluna: "col_3", usar }]);
            await waitFor(() => expect(painel).not.toBeInTheDocument());
            await usuario.click(botao());
            await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
        });

        it("a escolher: cada opção diz a letra, também a que tem título", async () => {
            const sugestoes = [
                { coluna: "col_3", titulo: "Sem título, coluna D", exemplos: ["9.999,00"] },
                { coluna: "total", titulo: "Total", exemplos: ["120,50"] },
            ];
            const { usuario } = await abrirCom({ ...COL_3, situacao: "escolher", usar: null, tituloUsar: null, sugestoes });
            const painel = await painelDosNomes(CONFERIR);
            expect(campoDe(painel, COL_3.titulo)).toHaveAccessibleDescription(
                "dinheiro Na regra, esta coluna não tem título. Escolha a certa pela letra dela na planilha.",
            );
            await usuario.click(campoDe(painel, COL_3.titulo));
            await screen.findByRole("option", { name: "Sem título, coluna C" });
            expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
                "Sem título, coluna D9.999,00",
                "Total, coluna E120,50",
                "Sem título, coluna C",
            ]);
            await usuario.click(screen.getByRole("option", { name: "Total, coluna E" }));
            await dizAColuna(painel, "E");
        });
    });

    it("a lista abre com as sugestões e os exemplos, e depois as outras colunas da planilha", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await usuario.click(campoDe(await painelDosNomes(), "VL_ICMS_ST"));
        await screen.findByRole("option", { name: "Observação" });
        const lista = screen.getAllByRole("option");
        expect(lista.map((o) => o.textContent)).toEqual(["Valor do ICMS ST120,50; 0,00; 87,10", "Período", "Observação"]);
        expect(lista[0]).toHaveAccessibleDescription("120,50; 0,00; 87,10");
    });

    it("a mesma mudança em duas bases é uma pergunta só, e a resposta vale para as duas", async () => {
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11), nomesDe(LIVRO_10)] }));
        const { usuario } = await abrir("?a=2&b=5&b=4");
        const painel = await painelDosNomes(NAS_DUAS_BASES);
        expect(screen.getAllByRole("group", { name: /de nome/ })).toHaveLength(1);
        expect(painel.closest("li")).toBe(opcao(fiscal(), /^11\/2025/).closest("li"));
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        expect(vi.mocked(confirmarNomes).mock.lastCall![0].confirmadas).toEqual(
            [5, 4].flatMap((baseId) => [
                { baseId, coluna: "periodo", usar: "per_odo" },
                { baseId, coluna: "vl_icms_st", usar: "valor_do_icms_st" },
            ]),
        );
    });

    it("marcar outra base não tira o painel da tela, nem o que já foi escolhido", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await escolherColuna(usuario, await painelDosNomes(), "VL_ICMS_ST", "Valor do ICMS ST");
        let responder = (_: never) => {};
        vi.mocked(conferirNomes).mockReturnValue(new Promise((r) => (responder = r)));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await waitFor(() => expect(conferirNomes).toHaveBeenCalledTimes(2));
        expect(campoDe(await painelDosNomes(), "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
        await act(async () => responder(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11), nomesDe(LIVRO_10)] })));
        expect(campoDe(await painelDosNomes(NAS_DUAS_BASES), "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
    });

    it("a recusa aparece no painel, com o motivo, e o que foi escolhido continua lá", async () => {
        const error = 'Na mesma chave, "Período" não pode ficar no lugar de "Periodo" e de "VL_ICMS_ST".';
        vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(400, { error }));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Período");
        await usuario.click(usarELembrar(painel));
        expect(await within(painel).findByRole("alert")).toHaveTextContent(error);
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Período");
        expect(fetchBases).toHaveBeenCalledTimes(1);

        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        expect(within(painel).queryByRole("alert")).not.toBeInTheDocument();
        await usuario.click(usarELembrar(painel));
        await waitFor(semPainel);
    });

    it("sem resposta do app ao gravar, o painel diz isso", async () => {
        vi.mocked(confirmarNomes).mockRejectedValueOnce(new Error("Network Error"));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        expect(await within(painel).findByRole("alert")).toHaveTextContent("O app não respondeu.");
    });

    it("se algo mudou em outra janela, o painel diz o quê, e a tela mostra como está agora", async () => {
        const error = 'A regra de estorno "Estorno por documento" mudou em Regras: as colunas. Confira e concilie de novo.';
        vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(409, { error, codigo: "TELA_ATRASADA" }));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        servidor.estorno = [{ ...regra(20, "Estorno por número", 1), coluna_a: "numero" }];
        servidor.bases = [{ ...RAZAO_11, rowCount: 77 }, LIVRO_11];
        await usuario.click(usarELembrar(painel));
        expect(await screen.findByRole("alert")).toHaveTextContent(error);
        await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Estorno por número"));
        expect(opcao(contabil(), /77 linhas/)).toBeChecked();
        // A regra é outra: a pergunta é refeita com ela.
        await waitFor(() => expect(conferirNomes).toHaveBeenCalledTimes(2));
    });

    it("bases que não podem ser juntadas: a frase aparece no lado delas, e nada é enviado", async () => {
        const mensagem = "Estas bases chamam a mesma coluna de nomes diferentes: Nota e Nota Fiscal. Concilie uma de cada vez.";
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ bases: [], impedimentos: [{ lado: "b", mensagem }] }));
        const { usuario } = await abrir("?a=2&b=5&b=4");
        expect(await within(fiscal()).findByText(mensagem)).toBeInTheDocument();
        // Aparece sozinha: quem não a vê tem de ouvi-la.
        expect(within(fiscal()).getByText(mensagem).closest("[role=status]")).toBeInTheDocument();
        expect(within(contabil()).queryByText(mensagem)).not.toBeInTheDocument();
        await usuario.click(botao());
        expect(createConciliacao).not.toHaveBeenCalled();
        expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus();

        vi.mocked(conferirNomes).mockResolvedValue(resposta(NADA_MUDOU));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await waitFor(() => expect(screen.queryByText(mensagem)).not.toBeInTheDocument());
        await usuario.click(botao());
        await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
    });

    it("Corrigir a regra leva à regra da coluna e, na volta, a tela está como antes", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.type(nome(), " editado");
        const escrito = (nome() as HTMLInputElement).value;
        const caminho = within(painel).getByRole("link", { name: "Corrigir a regra" });
        expect(caminho).toHaveAttribute("href", "/regras/conciliacao/10");
        await sairEVoltar(usuario, () => usuario.click(caminho));
        expect(nome()).toHaveValue(escrito);
        expect(campoDe(await painelDosNomes(), "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
    });

    it("coluna de mais de uma regra tem um caminho para cada uma", async () => {
        vi.mocked(conferirNomes).mockResolvedValue(
            resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [PERIODO, { ...VALOR, papel: "cancelamento", regras: ["cancelamento"] }])] }),
        );
        await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent(/^Escolha a coluna$/);
        expect(within(painel).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
            ["Corrigir a regra de conciliação", "/regras/conciliacao/10"],
            ["Corrigir a regra de cancelamento", "/regras/cancelamento/30"],
        ]);
    });

    it("a base que está sendo lida não tem painel, e a pergunta vem quando a leitura termina", async () => {
        servidor.bases = [RAZAO_11, { ...LIVRO_11, ingest_status: "RUNNING", ingest_in_progress: true }];
        const { cache } = await abrir("?a=2&b=5");
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        await act(async () => {});
        semPainel();
        servidor.bases = [RAZAO_11, { ...LIVRO_11, leituras: 1 }];
        await recarregar(cache, "bases");
        expect(await painelDosNomes()).toBeInTheDocument();
    });

    it("a que já foi conferida não pergunta nem impede", async () => {
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [{ ...PERIODO, situacao: "lembrada" }])] }));
        const { usuario } = await abrir("?a=2&b=5");
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        await act(async () => {});
        semPainel();
        await usuario.click(botao());
        await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
    });

    it.each<[string, () => Promise<never>]>([
        ["pendente", () => new Promise(() => {})],
        ["com erro", () => Promise.reject(recusa(500, {}))],
    ])("com a conferência %s, Conciliar envia, e a coluna que falta aparece como sempre", async (_, conferir) => {
        vi.mocked(conferirNomes).mockImplementation(conferir);
        recusar(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]));
        const { usuario } = await abrir("?a=2&b=5");
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        await usuario.click(botao());
        expect(await within(fiscal()).findByText(/A coluna "Nota Fiscal"/)).toBeInTheDocument();
        expect(within(fiscal()).getByRole("link", { name: "Corrigir as regras" })).toBeInTheDocument();
        expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus();
    });

    it("a pergunta que chega depois da recusa fica no lugar dela, e gravar resolve as duas", async () => {
        let responder = (_: never) => {};
        vi.mocked(conferirNomes).mockReturnValue(new Promise((r) => (responder = r)));
        recusar(falta(LIVRO_11, "VL_ICMS_ST", ["conciliacao"]));
        const { usuario } = await abrir("?a=2&b=5");
        await usuario.click(botao());
        await within(fiscal()).findByText(/A coluna "VL_ICMS_ST"/);
        await act(async () => responder(resposta(NOMES)));
        const painel = await painelDosNomes();
        expect(screen.queryByText(/A coluna "VL_ICMS_ST"/)).not.toBeInTheDocument();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        await waitFor(semPainel);
        expect(screen.queryByText(/A coluna "VL_ICMS_ST"/)).not.toBeInTheDocument();
    });

    it("a conferência pedida antes de gravar não traz a pergunta de volta", async () => {
        const antiga = adiada();
        const { usuario, cache } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        vi.mocked(conferirNomes).mockReturnValueOnce(antiga.promessa);
        void cache.invalidateQueries({ queryKey: ["nomesDeColuna"] });
        await waitFor(() => expect(conferirNomes).toHaveBeenCalledTimes(2));
        await usuario.click(usarELembrar(painel));
        await waitFor(semPainel);
        await act(async () => antiga.responder(resposta(NOMES)));
        semPainel();
        await usuario.click(botao());
        await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
    });

    it("com outra regra e a pergunta dela por chegar, não grava as respostas da anterior", async () => {
        servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
        servidor.rodadas = [rodada()];
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        const nova = adiada();
        vi.mocked(conferirNomes).mockReturnValue(nova.promessa);
        await escolher(usuario, "Regra de conciliação", "Razão x Saídas");
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
        expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "true");
        await usuario.click(usarELembrar(painel));
        expect(confirmarNomes).not.toHaveBeenCalled();

        await act(async () => nova.responder(resposta(NOMES)));
        await waitFor(() => expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "false"));
        await usuario.click(usarELembrar(painel));
        expect(vi.mocked(confirmarNomes).mock.lastCall![0]).toMatchObject({ configConciliacaoId: 11 });
    });

    it("enquanto grava, não dá para trocar uma escolha nem gravar de novo", async () => {
        const gravacao = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.dblClick(usarELembrar(painel));
        await waitFor(() => expect(campoDe(painel, "VL_ICMS_ST")).toBeDisabled());
        expect(campoDe(painel, "Periodo")).toBeDisabled();
        await usuario.click(usarELembrar(painel));
        expect(confirmarNomes).toHaveBeenCalledTimes(1);

        await act(async () => gravacao.falhar(recusa(400, { error: "Não serve." })));
        expect(await within(painel).findByRole("alert")).toHaveTextContent("Não serve.");
        expect(campoDe(painel, "VL_ICMS_ST")).toBeEnabled();
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
    });

    it("se as colunas da base não carregam, o painel diz por quê e tenta de novo", async () => {
        vi.mocked(getBaseColumns).mockRejectedValueOnce(recusa(500, { error: "Banco ocupado" }));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        expect(await within(painel).findByText("Não foi possível carregar as colunas: Banco ocupado")).toBeInTheDocument();
        await usuario.click(within(painel).getByRole("button", { name: "Tentar de novo" }));
        await waitFor(() => expect(within(painel).queryByText(/Banco ocupado/)).not.toBeInTheDocument());
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Observação");
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Observação");
    });

    it("Conciliar com nomes por conferir diz isso em cada painel, até ele ser gravado", async () => {
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(RAZAO_11), nomesDe(LIVRO_11), nomesDe(LIVRO_10)] }));
        vi.mocked(confirmarNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11), nomesDe(LIVRO_10)] }));
        const { usuario } = await abrir("?a=2&b=5&b=4");
        const daFiscal = await painelDosNomes(NAS_DUAS_BASES);
        const daContabil = within(contabil()).getByRole("group", { name: DUAS_COLUNAS });
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        await usuario.click(botao());
        expect(within(daContabil).getByRole("alert")).toHaveTextContent("Confira os nomes desta base antes de conciliar.");
        expect(within(daFiscal).getByRole("alert")).toHaveTextContent("Confira os nomes destas bases antes de conciliar.");
        for (const painel of [daContabil, daFiscal]) {
            expect(within(painel).getByText("Escolha a coluna.")).toBeInTheDocument();
            expect(campoDe(painel, "VL_ICMS_ST")).toBeInvalid();
        }
        expect(campoDe(daContabil, "VL_ICMS_ST")).toHaveFocus();
        expect(createConciliacao).not.toHaveBeenCalled();

        await escolherColuna(usuario, daContabil, "VL_ICMS_ST", "Valor do ICMS ST");
        expect(within(daContabil).queryByText("Escolha a coluna.")).not.toBeInTheDocument();
        await usuario.click(usarELembrar(daContabil));
        await waitFor(() => expect(within(contabil()).queryByRole("alert")).not.toBeInTheDocument());
        expect(within(daFiscal).getByRole("alert")).toBeInTheDocument();
    });

    it("se a pergunta some depois do que mudou em outra janela, o motivo continua na tela", async () => {
        const error = 'A regra de estorno "Estorno por documento" mudou em Regras: as colunas. Confira e concilie de novo.';
        vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(409, { error, codigo: "TELA_ATRASADA" }));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        servidor.estorno = [{ ...regra(20, "Estorno por documento", 1), coluna_a: "numero" }];
        vi.mocked(conferirNomes).mockResolvedValue(resposta(NADA_MUDOU));
        await usuario.click(usarELembrar(painel));
        await waitFor(semPainel);
        expect(await screen.findByRole("alert")).toHaveTextContent(`Os nomes não foram gravados. ${error}`);
    });

    it("a recusa de antes sai quando a regra ou as bases do painel mudam", async () => {
        servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
        servidor.rodadas = [rodada()];
        vi.mocked(confirmarNomes).mockRejectedValue(recusa(400, { error: "Não serve." }));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        await within(painel).findByText("Não serve.");
        await escolher(usuario, "Regra de conciliação", "Razão x Saídas");
        await waitFor(() => expect(screen.queryByText("Não serve.")).not.toBeInTheDocument());

        await waitFor(() => expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "false"));
        await usuario.click(usarELembrar(painel));
        await within(painel).findByText("Não serve.");
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11), nomesDe(LIVRO_10)] }));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await painelDosNomes(NAS_DUAS_BASES);
        expect(screen.queryByText("Não serve.")).not.toBeInTheDocument();
    });

    it("enquanto os nomes são gravados, bases, etapas e regras não mudam, e o rodapé diz por quê", async () => {
        servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
        servidor.rodadas = [rodada()];
        const gravacao = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        expect(rodape()).toBe("Gravando os nomes…");
        // Travados sem perder o foco nem a marca.
        for (const caixa of [opcao(fiscal(), /^10\/2025/), opcao(fiscal(), /^11\/2025/), etapa("Separar notas canceladas")]) {
            const antes = caixa.getAttribute("aria-checked");
            expect(caixa).toHaveAttribute("aria-disabled", "true");
            expect(caixa).toBeEnabled();
            await usuario.click(caixa);
            expect(caixa).toHaveFocus();
            await usuario.keyboard(" ");
            expect(caixa).toHaveAttribute("aria-checked", antes);
        }
        expect(escolhaDe("Regra de conciliação")).toHaveAttribute("aria-disabled", "true");
        await usuario.click(escolhaDe("Regra de conciliação"));
        await usuario.keyboard("{Enter}");
        expect(screen.queryByRole("option")).not.toBeInTheDocument();
        expect(conferirNomes).toHaveBeenCalledTimes(1);

        await act(async () => gravacao.falhar(recusa(400, { error: "Não serve." })));
        expect(await within(painel).findByRole("alert")).toHaveTextContent("Não serve.");
        expect(rodape()).toMatch(/^Vai cruzar/);
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        expect(opcao(fiscal(), /^10\/2025/)).toBeChecked();
    });

    it("a base que some da lista durante a gravação só some depois, e a recusa vai para o rodapé", async () => {
        const gravacao = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        const { usuario, cache } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        // Uma importada chega, e a marcada sai.
        servidor.bases = [RAZAO_11, LIVRO_10, base(9, "FISCAL", "Livro de Entradas", "12/2025", 7)];
        await recarregar(cache, "bases");
        expect(opcao(fiscal(), /^11\/2025/)).toBeChecked();
        expect(within(fiscal()).queryByRole("checkbox", { description: /^12\/2025/ })).not.toBeInTheDocument();
        expect(painel).toBeInTheDocument();

        await act(async () => gravacao.falhar(recusa(400, { error: "Não serve." })));
        expect(await screen.findByRole("alert")).toHaveTextContent("Os nomes não foram gravados. Não serve.");
        expect(opcao(fiscal(), /^12\/2025/)).not.toBeChecked();
        expect(within(fiscal()).queryByRole("checkbox", { description: /^11\/2025/ })).not.toBeInTheDocument();
        semPainel();
    });

    it("a regra que some da lista durante a gravação só some depois, e a recusa vai para o rodapé", async () => {
        const gravacao = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        const { usuario, cache } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        servidor.conciliacao = [regra(11, "Razão x Saídas")];
        await recarregar(cache, "configsConciliacao");
        expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Razão x Livro");
        await act(async () => gravacao.falhar(new Error("Network Error")));
        expect(await screen.findByRole("alert")).toHaveTextContent("Não deu para saber se os nomes foram gravados. O app não respondeu.");
        expect(screen.getByRole("alert")).not.toHaveTextContent(/conciliação/);
        expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Escolha a regra");
    });

    it("se a pergunta de agora não tem mais as colunas recusadas, a recusa vai para o rodapé", async () => {
        const gravacao = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        const { usuario, cache } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [PERIODO])] }));
        await recarregar(cache, "nomesDeColuna");
        await painelDosNomes("1 coluna mudou de nome nesta base");
        await act(async () => gravacao.falhar(recusa(400, { error: "Não serve." })));
        expect(await screen.findByRole("alert")).toHaveTextContent("Os nomes não foram gravados. Não serve.");
    });

    it("gravado, se a base mudou na lista enquanto isso, vale como resposta antiga até a nova chegar", async () => {
        const gravacao = adiada();
        const nova = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(RAZAO_11), nomesDe(LIVRO_11)] }));
        const { usuario, cache } = await abrir("?a=2&b=5");
        const daFiscal = await painelDosNomes();
        const daContabil = within(contabil()).getByRole("group", { name: DUAS_COLUNAS });
        await escolherColuna(usuario, daContabil, "VL_ICMS_ST", "Observação");
        await escolherColuna(usuario, daFiscal, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(daFiscal));
        servidor.bases = [RAZAO_11, { ...LIVRO_11, leituras: 2 }];
        await recarregar(cache, "bases");
        expect(conferirNomes).toHaveBeenCalledTimes(1);

        vi.mocked(conferirNomes).mockReturnValue(nova.promessa);
        await act(async () => gravacao.responder(resposta({ ...NOMES, bases: [nomesDe(RAZAO_11)] })));
        await waitFor(() => expect(conferirNomes).toHaveBeenCalledTimes(2));
        expect(within(fiscal()).queryByRole("group", { name: DUAS_COLUNAS })).not.toBeInTheDocument();
        expect(campoDe(daContabil, "VL_ICMS_ST")).toHaveTextContent("Observação");
        await usuario.click(usarELembrar(daContabil));
        expect(confirmarNomes).toHaveBeenCalledTimes(1);
        await usuario.click(botao());
        await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
    });

    it("sem resposta ao gravar, a conferência é repetida, e até ela chegar não se grava de novo", async () => {
        const nova = adiada();
        vi.mocked(confirmarNomes).mockRejectedValueOnce(new Error("Network Error"));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        vi.mocked(conferirNomes).mockReturnValue(nova.promessa);
        await usuario.click(usarELembrar(painel));
        expect(await within(painel).findByRole("alert")).toHaveTextContent("Não deu para saber se os nomes foram gravados.");
        expect(conferirNomes).toHaveBeenCalledTimes(2);
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        expect(confirmarNomes).toHaveBeenCalledTimes(1);

        // Não tinha gravado: dá para tentar de novo, com as mesmas respostas.
        await act(async () => nova.responder(resposta(NOMES)));
        await waitFor(() => expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "false"));
        expect(within(painel).getByRole("alert")).toBeInTheDocument();
        expect(campoDe(painel, "VL_ICMS_ST")).toHaveTextContent("Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        await waitFor(semPainel);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it.each([
        ["ainda por chegar", false],
        ["já respondida", true],
    ])("a gravação que termina depois de sair da tela refaz a conferência de outra base: %s", async (_, respondida) => {
        const gravacao = adiada();
        const antiga = adiada();
        vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        await usuario.click(usarELembrar(painel));
        await usuario.click(screen.getByRole("link", { name: "Cancelar" }));

        await usuario.click(screen.getByRole("link", { name: "Nova conciliação" }));
        await screen.findByRole("button", { name: "Conciliar" });
        const daOutra: ConferenciaDeNomes = { ...NOMES, bases: [nomesDe(LIVRO_10)] };
        vi.mocked(conferirNomes).mockReturnValue(respondida ? Promise.resolve(resposta(daOutra)) : antiga.promessa);
        await usuario.click(opcao(contabil(), /^11\/2025/));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        expect(conferirNomes).toHaveBeenCalledTimes(2);
        if (respondida) await painelDosNomes();

        // As mesmas colunas, agora gravadas, menos uma.
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_10, [PERIODO])] }));
        await act(async () => gravacao.responder(resposta(NADA_MUDOU)));
        await painelDosNomes("1 coluna mudou de nome nesta base");
        expect(conferirNomes).toHaveBeenCalledTimes(3);
    });

    it("a conferência repetida que não responde só trava a pergunta dela", async () => {
        vi.mocked(confirmarNomes).mockRejectedValueOnce(new Error("Network Error"));
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes();
        await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
        vi.mocked(conferirNomes).mockReturnValue(adiada().promessa);
        await usuario.click(usarELembrar(painel));
        await waitFor(() => expect(conferirNomes).toHaveBeenCalledTimes(2));
        expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "true");

        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_10)] }));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        const daOutra = await painelDosNomes();
        await waitFor(() => expect(usarELembrar(daOutra)).toHaveAttribute("aria-disabled", "false"));

        // De volta à primeira, ela continua sem resposta.
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await waitFor(() => expect(usarELembrar(within(fiscal()).getByRole("group", { name: DUAS_COLUNAS }))).toHaveAttribute("aria-disabled", "true"));
    });

    describe("já conferidas", () => {
        const lembrada = (coluna: ColunaComOutroNome, usar = coluna.usar, tituloUsar = coluna.tituloUsar): ColunaComOutroNome => ({
            ...coluna,
            situacao: "lembrada",
            usar,
            tituloUsar,
            sugestoes: [],
        });
        const conferencia = (...bases: NomesDaBase[]) => resposta({ bases, impedimentos: [] });
        const VALOR_LEMBRADO = lembrada(VALOR, "valor_do_icms_st", "Valor do ICMS ST");
        const TROCADA = conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO, "observa_o", "Observação"), VALOR_LEMBRADO]));
        const DUAS = "2 colunas com outro nome, já conferidas";
        const linha = (texto: string) => within(fiscal()).findByText(texto);
        const ver = () => within(fiscal()).getByRole("button", { name: "Ver" });
        const trocarDe = (titulo: string) => within(fiscal()).getByRole("button", { name: `Trocar a coluna de ${titulo}` });
        const abrirTroca = async (usuario: ReturnType<typeof userEvent.setup>, titulo = "Periodo") => {
            await usuario.click(ver());
            await usuario.click(trocarDe(titulo));
        };

        beforeEach(() => {
            vi.mocked(conferirNomes).mockResolvedValue(conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO), VALOR_LEMBRADO])));
            vi.mocked(confirmarNomes).mockResolvedValue(TROCADA);
        });

        it("o que já foi conferido é uma linha recolhida, e não impede de conciliar", async () => {
            const cinco = ["Periodo", "Divisao", "NumeroNF", "CNPJ_Forn", "Vlr"].map((titulo) =>
                lembrada({ ...PERIODO, coluna: titulo.toLowerCase(), titulo }),
            );
            vi.mocked(conferirNomes).mockResolvedValue(conferencia(nomesDe(LIVRO_11, cinco)));
            const { usuario } = await abrir("?a=2&b=5");
            await linha("5 colunas com outro nome, já conferidas");
            semPainel();
            expect(opcao(fiscal(), /^11\/2025/)).toHaveAccessibleDescription(/5 colunas com outro nome, já conferidas/);
            expect(ver()).toHaveAttribute("aria-expanded", "false");
            expect(screen.queryByText(/no lugar de/)).not.toBeInTheDocument();
            expect(getBaseColumns).not.toHaveBeenCalled();
            await usuario.click(ver());
            expect(ver()).toHaveAttribute("aria-expanded", "true");
            expect(within(fiscal()).getAllByText(/^Período no lugar de /)).toHaveLength(5);
            await usuario.click(ver());
            expect(screen.queryByText(/no lugar de/)).not.toBeInTheDocument();
            await usuario.click(botao());
            await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
        });

        it("Trocar corrige uma confirmação na hora", async () => {
            const colunas = [
                { col_index: 0, letra: "A", excel_name: "Período", sqlite_name: "per_odo" },
                { col_index: 1, letra: "B", excel_name: "Competência", sqlite_name: "competencia" },
            ];
            vi.mocked(getBaseColumns).mockResolvedValue(resposta({ data: colunas }));
            vi.mocked(confirmarNomes).mockResolvedValue(
                conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO, "competencia", "Competência"), VALOR_LEMBRADO])),
            );
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            expect(campoDe(fiscal(), "Periodo")).toHaveFocus();
            expect(campoDe(fiscal(), "Periodo")).toHaveTextContent("Período");
            await escolherColuna(usuario, fiscal(), "Periodo", "Competência");
            expect(vi.mocked(confirmarNomes).mock.lastCall![0]).toMatchObject({ basesFiscais: [5], mostrado: { bases: [{ id: 2 }, { id: 5 }] } });
            expect(vi.mocked(confirmarNomes).mock.lastCall![0].confirmadas).toEqual([{ baseId: 5, coluna: "periodo", usar: "competencia" }]);
            expect(await linha("Competência no lugar de Periodo")).toHaveAttribute("aria-live", "polite");
            expect(trocarDe("Periodo")).toHaveFocus();
            expect(within(fiscal()).getByText("Valor do ICMS ST no lugar de VL_ICMS_ST")).toBeInTheDocument();
        });

        it("depois de Usar e lembrar, o foco vai para a linha recolhida, e ela é anunciada", async () => {
            vi.mocked(conferirNomes).mockResolvedValue(resposta(NOMES));
            vi.mocked(confirmarNomes).mockResolvedValue(conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO), VALOR_LEMBRADO])));
            const { usuario } = await abrir("?a=2&b=5");
            const painel = await painelDosNomes();
            // O lugar do anúncio já existe antes dele. O outro é o da sugestão de formato, que vem depois.
            const [anuncio] = within(painel.closest("li")!).getAllByRole("status");
            expect(anuncio).toBeEmptyDOMElement();
            await escolherColuna(usuario, painel, "VL_ICMS_ST", "Valor do ICMS ST");
            await usuario.click(usarELembrar(painel));
            await waitFor(semPainel);
            expect(anuncio).toBeInTheDocument();
            expect(anuncio).toHaveTextContent(DUAS);
            expect(ver()).toHaveFocus();
        });

        it("sair da troca sem escolher devolve o foco ao Trocar e não grava", async () => {
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            // O primeiro Esc fecha só a lista.
            await usuario.keyboard("{Enter}");
            await screen.findByRole("option", { name: "Observação" });
            await usuario.keyboard("{Escape}");
            expect(screen.queryByRole("option")).not.toBeInTheDocument();
            expect(campoDe(fiscal(), "Periodo")).toHaveFocus();
            await usuario.keyboard("{Escape}");
            expect(trocarDe("Periodo")).toHaveFocus();

            await usuario.click(trocarDe("Periodo"));
            await usuario.click(within(fiscal()).getByRole("button", { name: "Cancelar" }));
            expect(trocarDe("Periodo")).toHaveFocus();
            expect(within(fiscal()).getByText("Período no lugar de Periodo")).toBeInTheDocument();
            expect(confirmarNomes).not.toHaveBeenCalled();
        });

        it("enquanto a troca é gravada, não há outra troca nem conciliação", async () => {
            const gravacao = adiada();
            vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            await usuario.click(trocarDe("VL_ICMS_ST"));
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            expect(campoDe(fiscal(), "VL_ICMS_ST")).toBeDisabled();
            expect(trocarDe("Periodo")).toHaveAttribute("aria-disabled", "true");
            expect(trocarDe("Periodo")).toHaveFocus();
            await usuario.click(trocarDe("Periodo"));
            expect(within(fiscal()).queryByRole("combobox", { name: "Periodo" })).not.toBeInTheDocument();
            for (const quem of [within(fiscal()).getByRole("button", { name: "Cancelar" }), ver()]) {
                expect(quem).toHaveAttribute("aria-disabled", "true");
                await usuario.click(quem);
                expect(quem).toHaveFocus();
            }
            expect(campoDe(fiscal(), "VL_ICMS_ST")).toBeInTheDocument();
            expect(rodape()).toBe("Gravando os nomes…");
            // Sairia com a coluna de antes.
            expect(botao()).toHaveAttribute("aria-disabled", "true");
            await usuario.click(botao());
            expect(createConciliacao).not.toHaveBeenCalled();

            await act(async () => gravacao.responder(TROCADA));
            await linha("Observação no lugar de Periodo");
            expect(confirmarNomes).toHaveBeenCalledTimes(1);
            expect(campoDe(fiscal(), "VL_ICMS_ST")).toBeEnabled();
            await usuario.click(botao());
            await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(1));
        });

        it("com a resposta de outra regra por chegar, não troca", async () => {
            servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
            servidor.rodadas = [rodada()];
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            const nova = adiada();
            vi.mocked(conferirNomes).mockReturnValue(nova.promessa);
            await escolher(usuario, "Regra de conciliação", "Razão x Saídas");
            expect(campoDe(fiscal(), "Periodo")).toBeDisabled();
            expect(trocarDe("VL_ICMS_ST")).toHaveAttribute("aria-disabled", "true");
            await usuario.click(trocarDe("VL_ICMS_ST"));
            expect(within(fiscal()).queryByRole("combobox", { name: "VL_ICMS_ST" })).not.toBeInTheDocument();

            await act(async () => nova.responder(conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO), VALOR_LEMBRADO]))));
            await waitFor(() => expect(campoDe(fiscal(), "Periodo")).toBeEnabled());
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            expect(confirmarNomes).toHaveBeenCalledTimes(1);
            expect(vi.mocked(confirmarNomes).mock.lastCall![0]).toMatchObject({ configConciliacaoId: 11 });
        });

        it("a troca recusada diz por quê, na linha dela, que fica com a coluna de antes", async () => {
            const error = 'Na mesma chave, "Valor do ICMS ST" não pode ficar no lugar de "Periodo" e de "VL_ICMS_ST".';
            vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(400, { error }));
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            await escolherColuna(usuario, fiscal(), "Periodo", "Valor do ICMS ST");
            const aviso = await within(fiscal()).findByRole("alert");
            expect(aviso).toHaveTextContent(error);
            expect(aviso.closest("li")).toHaveTextContent("Período no lugar de Periodo");
            expect(trocarDe("Periodo")).toHaveFocus();

            await usuario.click(trocarDe("Periodo"));
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            await linha("Observação no lugar de Periodo");
            expect(within(fiscal()).queryByRole("alert")).not.toBeInTheDocument();
        });

        it("se algo mudou em outra janela, a troca diz o quê no rodapé, e a tela mostra como está agora", async () => {
            const error = 'A regra de estorno "Estorno por documento" mudou em Regras: as colunas. Confira e concilie de novo.';
            vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(409, { error, codigo: "TELA_ATRASADA" }));
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            servidor.estorno = [{ ...regra(20, "Estorno por número", 1), coluna_a: "numero" }];
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            expect(await screen.findByRole("alert")).toHaveTextContent(`Os nomes não foram gravados. ${error}`);
            expect(within(fiscal()).queryByRole("alert")).not.toBeInTheDocument();
            await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Estorno por número"));
            expect(await linha("Período no lugar de Periodo")).toBeInTheDocument();
        });

        it("se as colunas da base não carregam, o campo da troca diz por quê e tenta de novo", async () => {
            vi.mocked(getBaseColumns).mockRejectedValueOnce(recusa(500, { error: "Banco ocupado" }));
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            await within(fiscal()).findByText("Não foi possível carregar as colunas: Banco ocupado");
            await usuario.click(within(fiscal()).getByRole("button", { name: "Tentar de novo" }));
            await waitFor(() => expect(screen.queryByText(/Banco ocupado/)).not.toBeInTheDocument());
            expect(campoDe(fiscal(), "Periodo")).toHaveFocus();
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            await linha("Observação no lugar de Periodo");
        });

        it("com pendentes na mesma base, a linha fica embaixo do painel, e só o painel é cobrado", async () => {
            vi.mocked(conferirNomes).mockResolvedValue(conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO), VALOR])));
            const { usuario } = await abrir("?a=2&b=5");
            const painel = await painelDosNomes("1 coluna mudou de nome nesta base");
            const conferida = await linha("1 coluna com outro nome, já conferida");
            expect(painel.compareDocumentPosition(conferida)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
            await usuario.click(botao());
            expect(campoDe(painel, "VL_ICMS_ST")).toHaveFocus();
        });

        it("a falta que o app recusa aparece também na base que só tem conferidas", async () => {
            recusar(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]));
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await usuario.click(botao());
            expect(await within(fiscal()).findByText(/A coluna "Nota Fiscal"/)).toBeInTheDocument();
            expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus();
        });

        it("duas bases com as mesmas conferidas são uma linha só, e trocar vale para as duas", async () => {
            const duas = [lembrada(PERIODO), VALOR_LEMBRADO];
            vi.mocked(conferirNomes).mockResolvedValue(conferencia(nomesDe(LIVRO_11, duas), nomesDe(LIVRO_10, duas)));
            const { usuario } = await abrir("?a=2&b=5&b=4");
            await linha("2 colunas com outro nome em Livro de Entradas, 11/2025 e Livro de Entradas, 10/2025, já conferidas");
            await abrirTroca(usuario);
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            expect(vi.mocked(confirmarNomes).mock.lastCall![0].confirmadas).toEqual(
                [5, 4].map((baseId) => ({ baseId, coluna: "periodo", usar: "observa_o" })),
            );
        });

        it("a recusa de uma troca reabre a linha que apareceu recolhida", async () => {
            const gravacao = adiada();
            vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
            const { usuario, cache } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            // Uma conferência no meio tira a linha da tela e a traz de volta.
            const lembradas = conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO), VALOR_LEMBRADO]));
            for (const conferida of [resposta(NADA_MUDOU), lembradas]) {
                vi.mocked(conferirNomes).mockResolvedValue(conferida);
                await recarregar(cache, "nomesDeColuna");
            }
            await waitFor(() => expect(ver()).toHaveAttribute("aria-expanded", "false"));
            await act(async () => gravacao.falhar(recusa(400, { error: "Não serve." })));
            const aviso = await within(fiscal()).findByRole("alert");
            expect(ver()).toHaveAttribute("aria-expanded", "true");
            expect(aviso.closest("li")).toHaveTextContent("Período no lugar de Periodo");
        });

        it("sem resposta numa troca, a conferência é repetida, e a linha mostra o que ficou gravado", async () => {
            vi.mocked(confirmarNomes).mockRejectedValueOnce(new Error("Network Error"));
            const nova = adiada();
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            vi.mocked(conferirNomes).mockReturnValue(nova.promessa);
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            expect(await within(fiscal()).findByRole("alert")).toHaveTextContent("Não deu para saber se os nomes foram gravados.");
            expect(within(fiscal()).queryByRole("button", { name: "Trocar uma pela outra" })).not.toBeInTheDocument();
            await act(async () => nova.responder(TROCADA));
            await linha("Observação no lugar de Periodo");
            // Agora se sabe.
            expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        });

        it("desfazer uma troca volta à coluna de antes", async () => {
            const { usuario } = await abrir("?a=2&b=5");
            await linha(DUAS);
            await abrirTroca(usuario);
            await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
            await linha("Observação no lugar de Periodo");
            vi.mocked(confirmarNomes).mockResolvedValue(conferencia(nomesDe(LIVRO_11, [lembrada(PERIODO), VALOR_LEMBRADO])));
            await usuario.click(trocarDe("Periodo"));
            await escolherColuna(usuario, fiscal(), "Periodo", "Período");
            await linha("Período no lugar de Periodo");
            expect(vi.mocked(confirmarNomes).mock.calls.map(([p]) => p.confirmadas)).toEqual([
                [{ baseId: 5, coluna: "periodo", usar: "observa_o" }],
                [{ baseId: 5, coluna: "periodo", usar: "per_odo" }],
            ]);
            expect(trocarDe("Periodo")).toHaveFocus();
        });

        describe("duas trocadas entre si", () => {
            const REPETIDA = 'Na mesma chave, "Valor do ICMS ST" não pode ficar no lugar de "Periodo" e de "VL_ICMS_ST".';
            const umaPelaOutra = () => within(fiscal()).getByRole("button", { name: "Trocar uma pela outra" });
            const DESTROCADAS = [lembrada(PERIODO, "valor_do_icms_st", "Valor do ICMS ST"), lembrada(VALOR, "per_odo", "Período")];

            it.each([
                ["uma base", [LIVRO_11], DUAS],
                ["um grupo", [LIVRO_11, LIVRO_10], "2 colunas com outro nome em Livro de Entradas, 11/2025 e Livro de Entradas, 10/2025, já conferidas"],
            ])("em %s, a recusa oferece trocar uma pela outra, num pedido só", async (_, bases, titulo) => {
                const das = (colunas: ColunaComOutroNome[]) => conferencia(...bases.map((b) => nomesDe(b, colunas)));
                vi.mocked(conferirNomes).mockResolvedValue(das([lembrada(PERIODO), VALOR_LEMBRADO]));
                vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(400, { error: REPETIDA })).mockResolvedValue(das(DESTROCADAS));
                const { usuario } = await abrir(`?a=2${bases.map((b) => `&b=${b.id}`).join("")}`);
                await linha(titulo);
                await abrirTroca(usuario);
                await escolherColuna(usuario, fiscal(), "Periodo", "Valor do ICMS ST");
                expect(await within(fiscal()).findByRole("alert")).toHaveTextContent(REPETIDA);
                await usuario.click(umaPelaOutra());
                await linha("Valor do ICMS ST no lugar de Periodo");
                expect(within(fiscal()).getByText("Período no lugar de VL_ICMS_ST")).toBeInTheDocument();
                expect(confirmarNomes).toHaveBeenCalledTimes(2);
                expect(vi.mocked(confirmarNomes).mock.lastCall![0].confirmadas).toEqual(
                    bases.flatMap(({ id: baseId }) => [
                        { baseId, coluna: "periodo", usar: "valor_do_icms_st" },
                        { baseId, coluna: "vl_icms_st", usar: "per_odo" },
                    ]),
                );
                expect(screen.queryByRole("alert")).not.toBeInTheDocument();
                expect(trocarDe("Periodo")).toHaveFocus();
            });

            it("se as duas juntas também são recusadas, mostra essa recusa na linha de onde se partiu", async () => {
                vi.mocked(confirmarNomes)
                    .mockRejectedValueOnce(recusa(400, { error: REPETIDA }))
                    .mockRejectedValueOnce(recusa(400, { error: "Também não serve." }));
                const { usuario } = await abrir("?a=2&b=5");
                await linha(DUAS);
                await abrirTroca(usuario, "VL_ICMS_ST");
                await escolherColuna(usuario, fiscal(), "VL_ICMS_ST", "Período");
                await within(fiscal()).findByText(REPETIDA);
                // Também com o campo aberto de novo.
                await usuario.click(trocarDe("VL_ICMS_ST"));
                await usuario.click(umaPelaOutra());
                const aviso = await within(fiscal()).findByRole("alert");
                await waitFor(() => expect(aviso).toHaveTextContent("Também não serve."));
                expect(aviso.closest("li")).toHaveTextContent("Valor do ICMS ST no lugar de VL_ICMS_ST");
                expect(screen.queryByText(REPETIDA)).not.toBeInTheDocument();
                expect(within(fiscal()).queryByRole("button", { name: "Trocar uma pela outra" })).not.toBeInTheDocument();
                expect(trocarDe("VL_ICMS_ST")).toHaveFocus();
            });

            it("a recusa por outro motivo não oferece", async () => {
                vi.mocked(confirmarNomes).mockRejectedValueOnce(recusa(400, { error: "Não serve." }));
                const { usuario } = await abrir("?a=2&b=5");
                await linha(DUAS);
                await abrirTroca(usuario);
                await escolherColuna(usuario, fiscal(), "Periodo", "Observação");
                await within(fiscal()).findByText("Não serve.");
                expect(within(fiscal()).queryByRole("button", { name: "Trocar uma pela outra" })).not.toBeInTheDocument();
            });
        });
    });
});

// ---------------------------------------------------------------- a regra que serve para as bases

const SERVE = "Todas as colunas desta regra existem nestas bases";

describe("a regra que vem escolhida", () => {
    /** Por base fiscal marcada; a do lado contábil não muda nada. */
    let servePara: Record<number, number[]>;
    const regraAtual = () => escolhaDe("Regra de conciliação").textContent;
    const nomesPedidosPara = () => vi.mocked(conferirNomes).mock.calls.map(([p]) => p.configConciliacaoId);

    beforeEach(() => {
        servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas"), regra(12, "Razão x Serviços")];
        servidor.rodadas = [rodada()];
        servePara = { 4: [10], 5: [11] };
        vi.mocked(fetchRegrasQueServem).mockImplementation(async (a, b) =>
            resposta({ ...NENHUMA_SERVE, conciliacao: a.length && b.length ? b.map((i) => servePara[i]).reduce((x, y) => x.filter((r) => y.includes(r))) : [] }),
        );
    });

    it("marcar a base troca a regra e diz por quê, e é ela que vai no pedido", async () => {
        const { usuario } = await abrir("?a=2");
        expect(regraAtual()).toBe("Razão x Livro");
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        expect(await within(regras()).findByText(SERVE)).toBeInTheDocument();
        expect(regraAtual()).toBe("Razão x Saídas");
        expect(fetchRegrasQueServem).toHaveBeenLastCalledWith([2], [5]);
        await usuario.click(botao());
        expect(pedido()).toMatchObject({ configConciliacaoId: 11, basesFiscais: [5] });
    });

    it("a explicação é anunciada uma vez, com o nome da regra, e o foco fica onde estava", async () => {
        const { usuario } = await abrir("?a=2");
        // O leitor só anuncia o que entra num lugar que ele já conhecia.
        const lugares = within(regras()).getAllByRole("status");
        expect(lugares.map((l) => l.textContent)).toEqual(["", "", ""]);
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await within(regras()).findByText(SERVE);
        expect(lugares.map((l) => l.textContent).filter(Boolean)).toEqual([`Razão x Saídas. ${SERVE}`]);
        expect(within(regras()).getAllByText(SERVE)).toHaveLength(1);
        expect(escolhaDe("Regra de conciliação")).not.toHaveAccessibleDescription(new RegExp(SERVE));
        expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus();
    });

    it("a da última conciliação que serve fica, sem explicação", async () => {
        servePara[5] = [11, 10];
        await abrir("?a=2&b=5");
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        expect(regraAtual()).toBe("Razão x Livro");
        expect(screen.queryByText(SERVE)).not.toBeInTheDocument();
    });

    it("escolher outra à mão tira a explicação, e marcar outra base não a troca mais", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        await escolher(usuario, "Regra de conciliação", "Razão x Serviços");
        expect(screen.queryByText(SERVE)).not.toBeInTheDocument();
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        expect(regraAtual()).toBe("Razão x Serviços");
        expect(fetchRegrasQueServem).toHaveBeenCalledTimes(1);
    });

    it("repetir uma conciliação não troca a regra dela", async () => {
        await abrir("?de=3&a=2&b=5");
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        expect(regraAtual()).toBe("Razão x Livro");
        expect(fetchRegrasQueServem).not.toHaveBeenCalled();
    });

    const irCorrigir = (usuario: ReturnType<typeof userEvent.setup>) => () =>
        usuario.click(within(contabil()).getByRole("button", { name: "Importar base contábil" }));

    it("quem sai e volta sem ter mexido na regra continua seguindo as bases", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        await sairEVoltar(usuario, irCorrigir(usuario), () => (servePara[5] = [12]));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Serviços"));
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Livro"));
    });

    it("quem tinha escolhido a regra a encontra na volta", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await escolher(usuario, "Regra de conciliação", "Razão x Serviços");
        await sairEVoltar(usuario, irCorrigir(usuario));
        await waitFor(() => expect(nomesPedidosPara()).toContain(12));
        expect(regraAtual()).toBe("Razão x Serviços");
    });

    it("se a chamada falha, fica a da última conciliação, e nada mais muda", async () => {
        vi.mocked(fetchRegrasQueServem).mockRejectedValue(new Error("timeout of 5000ms exceeded"));
        const { usuario } = await abrir("?a=2&b=5");
        await waitFor(() => expect(nomesPedidosPara()).toEqual([10]));
        expect(regraAtual()).toBe("Razão x Livro");
        expect(screen.queryByText(SERVE)).not.toBeInTheDocument();
        expect(fetchRegrasQueServem).toHaveBeenCalledTimes(1);
        await usuario.click(botao());
        expect(pedido()).toMatchObject({ configConciliacaoId: 10 });
    });

    it("com uma regra só de cada tipo, nada é perguntado ao app", async () => {
        servidor.conciliacao = [regra(10, "Razão x Livro")];
        await abrir("?a=2&b=5");
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        expect(fetchRegrasQueServem).not.toHaveBeenCalled();
    });

    it("na etapa desmarcada não há explicação", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        await usuario.click(etapa("Conciliar as duas bases"));
        expect(screen.queryByText(SERVE)).not.toBeInTheDocument();
    });

    it("até a resposta das bases de agora, a regra não muda nem é explicada, e vale a que está na tela", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        const nova = adiada();
        vi.mocked(fetchRegrasQueServem).mockReturnValue(nova.promessa);
        await usuario.click(opcao(contabil(), /^10\/2025/));
        expect(screen.queryByText(SERVE)).not.toBeInTheDocument();
        expect(regraAtual()).toBe("Razão x Saídas");
        await act(async () => nova.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [12] })));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Serviços"));
        expect(within(regras()).getByText(SERVE)).toBeInTheDocument();
    });

    it("Conciliar não espera a resposta, e a que chega depois não troca a regra enviada", async () => {
        const servem = adiada();
        const criacao = adiada();
        vi.mocked(fetchRegrasQueServem).mockReturnValue(servem.promessa);
        vi.mocked(createConciliacao).mockReturnValueOnce(criacao.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        await usuario.click(botao());
        expect(pedido()).toMatchObject({ configConciliacaoId: 10 });
        await act(async () => servem.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [11] })));
        await act(async () => criacao.falhar(recusaPor(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]))));
        expect(within(fiscal()).getByRole("link", { name: "Corrigir as regras" })).toHaveAttribute("href", "/regras/conciliacao/10");
        expect(regraAtual()).toBe("Razão x Livro");
    });

    it("removido um nome em Regras, a primeira resposta, pedida antes disso, não vale", async () => {
        const antiga = adiada();
        vi.mocked(fetchRegrasQueServem).mockReturnValueOnce(antiga.promessa);
        const { cache } = await abrir("?a=2&b=5");
        await waitFor(() => expect(fetchRegrasQueServem).toHaveBeenCalledTimes(1));
        act(() => esquecerConferencias(cache));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Saídas"));
        await act(async () => antiga.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [12] })));
        expect(regraAtual()).toBe("Razão x Saídas");
    });

    it("recusado o Conciliar, a regra volta a seguir as bases quando elas mudam", async () => {
        recusar(falta(LIVRO_10, "Nota Fiscal", ["conciliacao"]));
        const { usuario } = await abrir("?a=2&b=4");
        await waitFor(() => expect(nomesPedidosPara()).toEqual([10]));
        await usuario.click(botao());
        await within(fiscal()).findByText(/A coluna "Nota Fiscal"/);
        expect(regraAtual()).toBe("Razão x Livro");
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        expect(await within(regras()).findByText(SERVE)).toBeInTheDocument();
        expect(regraAtual()).toBe("Razão x Saídas");
    });

    it("a falta sai com a regra de que ela fala, quando outra entra por servir", async () => {
        servePara[4] = [];
        recusar(falta(RAZAO_11, "Documento", ["conciliacao"]));
        const { usuario } = await abrir("?a=2&b=4&b=5");
        await waitFor(() => expect(nomesPedidosPara()).toEqual([10]));
        await usuario.click(botao());
        await within(contabil()).findByText(/A coluna "Documento"/);
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await within(regras()).findByText(SERVE);
        expect(screen.queryByText(/A coluna "Documento"/)).not.toBeInTheDocument();
    });

    it("recusado antes da resposta, a regra enviada fica até as bases mudarem", async () => {
        const servem = adiada();
        vi.mocked(fetchRegrasQueServem).mockReturnValueOnce(servem.promessa);
        recusar(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]));
        const { usuario } = await abrir("?a=2&b=5");
        await usuario.click(botao());
        await within(fiscal()).findByText(/A coluna "Nota Fiscal"/);
        await act(async () => servem.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [11] })));
        expect(regraAtual()).toBe("Razão x Livro");
        expect(screen.queryByText(SERVE)).not.toBeInTheDocument();
        // Mexer numa etapa não é mexer nas bases.
        await usuario.click(etapa("Separar notas canceladas"));
        expect(regraAtual()).toBe("Razão x Livro");
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Saídas"));
        expect(within(regras()).getByText(SERVE)).toBeInTheDocument();
    });

    it("recusada a que serve, a explicação e a falta continuam, e sair e voltar não a prende", async () => {
        recusar(falta(LIVRO_11, "Nota Fiscal", ["conciliacao"]));
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        await usuario.click(botao());
        await within(fiscal()).findByText(/A coluna "Nota Fiscal"/);
        expect(within(regras()).getByText(SERVE)).toBeInTheDocument();
        await usuario.click(etapa("Separar notas canceladas"));
        expect(within(fiscal()).getByText(/A coluna "Nota Fiscal"/)).toBeInTheDocument();
        await sairEVoltar(usuario, irCorrigir(usuario), () => (servePara[5] = [12]));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Serviços"));
    });

    describe("a recusa que chega depois de as bases mudarem", () => {
        const daBase = (coluna: string) => `A coluna "${coluna}" (para alguma coisa) não existe na base "Livro de Entradas, 10/2025".`;
        const NO_RODAPE = `A conciliação não começou. ${daBase("Nota Fiscal")}`;
        const enviar = async (busca: string) => {
            const criacao = adiada();
            vi.mocked(createConciliacao).mockReturnValueOnce(criacao.promessa);
            const { usuario } = await abrir(busca);
            await waitFor(() => expect(nomesPedidosPara()).toHaveLength(1));
            await usuario.click(botao());
            const recusarAgora = (...colunas: string[]) =>
                act(async () => criacao.falhar(recusaPor(...(colunas.length ? colunas : ["Nota Fiscal"]).map((c) => falta(LIVRO_10, c, ["conciliacao"])))));
            return { usuario, recusarAgora };
        };

        it("com outras bases e outra regra, vai para o rodapé", async () => {
            const { usuario, recusarAgora } = await enviar("?a=2&b=4");
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            await usuario.click(opcao(fiscal(), /^11\/2025/));
            await within(regras()).findByText(SERVE);
            await recusarAgora();
            expect((await screen.findByRole("alert")).textContent).toBe(NO_RODAPE);
        });

        it("com várias colunas, o rodapé diz todas, uma vez cada", async () => {
            const { usuario, recusarAgora } = await enviar("?a=2&b=4");
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            await usuario.click(opcao(fiscal(), /^11\/2025/));
            await within(regras()).findByText(SERVE);
            await recusarAgora("Nota Fiscal", "Valor", "Nota Fiscal", "Situação");
            expect((await screen.findByRole("alert")).textContent).toBe(`${NO_RODAPE} ${daBase("Valor")} ${daBase("Situação")}`);
        });

        it("com a base desmarcada e marcada de novo, também", async () => {
            const { usuario, recusarAgora } = await enviar("?a=2&b=4");
            servePara[4] = [11];
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            await within(regras()).findByText(SERVE);
            await recusarAgora();
            expect(await screen.findByRole("alert")).toHaveTextContent(NO_RODAPE);
        });

        it("se a regra ainda pode ser trocada, também: a falta sumiria com ela", async () => {
            const { usuario, recusarAgora } = await enviar("?a=2&b=4");
            const servem = adiada();
            vi.mocked(fetchRegrasQueServem).mockReturnValue(servem.promessa);
            await usuario.click(opcao(fiscal(), /^11\/2025/));
            await recusarAgora();
            await act(async () => servem.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [11] })));
            await within(regras()).findByText(SERVE);
            expect(screen.getByRole("alert")).toHaveTextContent(NO_RODAPE);
        });

        it("com a mesma regra, a falta aparece no lado dela, e não no rodapé", async () => {
            servePara[5] = [10];
            const { usuario, recusarAgora } = await enviar("?a=2&b=4");
            await usuario.click(opcao(fiscal(), /^11\/2025/));
            await waitFor(() => expect(nomesPedidosPara()).toHaveLength(2));
            await recusarAgora();
            expect(await within(fiscal()).findByText(/A coluna "Nota Fiscal"/)).toBeInTheDocument();
            expect(screen.queryByText(/A conciliação não começou/)).not.toBeInTheDocument();
        });
    });

    it("recusada porque a regra foi excluída, os nomes esperam a que vai entrar", async () => {
        servePara[4] = [10, 11];
        vi.mocked(createConciliacao).mockRejectedValueOnce(recusa(409, { error: "A regra mudou.", codigo: "TELA_ATRASADA" }));
        const { usuario } = await abrir("?a=2&b=4");
        await waitFor(() => expect(nomesPedidosPara()).toEqual([10]));
        servidor.conciliacao = [regra(11, "Razão x Saídas"), regra(12, "Razão x Serviços")];
        const servem = adiada();
        vi.mocked(fetchRegrasQueServem).mockReturnValue(servem.promessa);
        await usuario.click(botao());
        await waitFor(() => expect(fetchRegrasQueServem).toHaveBeenCalledTimes(2));
        expect(regraAtual()).not.toBe("Razão x Livro");
        expect(nomesPedidosPara()).toEqual([10]);
        await act(async () => servem.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [12] })));
        await waitFor(() => expect(nomesPedidosPara()).toEqual([10, 12]));
    });

    it("na volta, não diz que ficou de fora uma regra que não estava na tela", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        await sairEVoltar(usuario, irCorrigir(usuario), () => (servidor.conciliacao = [regra(11, "Razão x Saídas"), regra(12, "Razão x Serviços")]));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Saídas"));
        expect(screen.queryByText(/ficou de fora/)).not.toBeInTheDocument();
    });

    it("se a base enviada some da lista, a regra segue as que ficaram", async () => {
        servidor.bases = [RAZAO_11, LIVRO_10, LIVRO_11];
        servePara = { 4: [10, 11], 5: [11] };
        vi.mocked(createConciliacao).mockRejectedValueOnce(recusa(409, { error: "A base mudou.", codigo: "TELA_ATRASADA" }));
        const { usuario } = await abrir("?a=2&b=4&b=5");
        await within(regras()).findByText(SERVE);
        servidor.bases = [RAZAO_11, LIVRO_10];
        await usuario.click(botao());
        await waitFor(() => expect(regraAtual()).toBe("Razão x Livro"));
    });

    it("se sobra uma regra ativa só, é ela que fica", async () => {
        servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
        const { cache } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        servidor.conciliacao = [regra(11, "Razão x Saídas")];
        await recarregar(cache, "configsConciliacao");
        expect(regraAtual()).toBe("Razão x Saídas");
    });

    it("depois de uma falha, a espera seguinte não traz a regra de uma resposta mais antiga", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        vi.mocked(fetchRegrasQueServem).mockRejectedValueOnce(new Error("timeout of 5000ms exceeded"));
        await usuario.click(opcao(fiscal(), /^10\/2025/));
        await waitFor(() => expect(regraAtual()).toBe("Razão x Livro"));
        vi.mocked(fetchRegrasQueServem).mockReturnValue(adiada().promessa);
        await usuario.click(opcao(contabil(), /^10\/2025/));
        await waitFor(() => expect(fetchRegrasQueServem).toHaveBeenCalledTimes(3));
        expect(regraAtual()).toBe("Razão x Livro");
        await usuario.click(botao());
        expect(pedido()).toMatchObject({ configConciliacaoId: 10 });
    });

    it("se perguntar de novo pelas mesmas bases falha, ficam a regra e a explicação", async () => {
        const { cache } = await abrir("?a=2&b=5");
        await within(regras()).findByText(SERVE);
        vi.mocked(fetchRegrasQueServem).mockRejectedValueOnce(new Error("Network Error"));
        await recarregar(cache, "regrasQueServem");
        expect(fetchRegrasQueServem).toHaveBeenCalledTimes(2);
        expect(regraAtual()).toBe("Razão x Saídas");
        expect(within(regras()).getByText(SERVE)).toBeInTheDocument();
    });

    describe("e as colunas com outro nome", () => {
        const RECONHECIDA: ConferenciaDeNomes = { bases: [nomesDe(LIVRO_11, [PERIODO])], impedimentos: [] };
        const UMA = "1 coluna mudou de nome nesta base";

        beforeEach(() => {
            vi.mocked(getBaseColumns).mockResolvedValue(
                resposta({
                    data: [
                        { col_index: 0, letra: "A", excel_name: "Período", sqlite_name: "per_odo" },
                        { col_index: 1, letra: "B", excel_name: "Observação", sqlite_name: "observa_o" },
                    ],
                }),
            );
            vi.mocked(conferirNomes).mockResolvedValue(resposta(RECONHECIDA));
            vi.mocked(confirmarNomes).mockResolvedValue(resposta(NADA_MUDOU));
        });

        it("os nomes só são conferidos com a regra que fica", async () => {
            const servem = adiada();
            vi.mocked(fetchRegrasQueServem).mockReturnValue(servem.promessa);
            await abrir("?a=2&b=5");
            await waitFor(() => expect(fetchRegrasQueServem).toHaveBeenCalled());
            expect(conferirNomes).not.toHaveBeenCalled();
            await act(async () => servem.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [11] })));
            await painelDosNomes(UMA);
            expect(nomesPedidosPara()).toEqual([11]);
        });

        it("a regra que segue as bases e está desmarcada não segura os nomes das outras", async () => {
            servidor.conciliacao = [regra(10, "Razão x Livro")];
            servidor.cancelamento = [regra(30, "Notas canceladas", 1), regra(31, "Outra", 1)];
            vi.mocked(fetchRegrasQueServem).mockReturnValue(adiada().promessa);
            await abrir("?a=2&b=5");
            await painelDosNomes(UMA);
        });

        it("depois de escolher uma coluna no painel, a resposta que chega não troca a regra", async () => {
            servePara[4] = servePara[5] = [11];
            const { usuario } = await abrir("?a=2&b=5");
            const painel = await painelDosNomes(UMA);
            const nova = adiada();
            vi.mocked(fetchRegrasQueServem).mockReturnValue(nova.promessa);
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            await escolherColuna(usuario, painel, "Periodo", "Observação");
            await act(async () => nova.responder(resposta({ ...NENHUMA_SERVE, conciliacao: [12] })));
            await waitFor(() => expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "false"));
            expect(regraAtual()).toBe("Razão x Saídas");
            expect(campoDe(painel, "Periodo")).toHaveTextContent("Observação");
        });

        it("a resposta que chega enquanto se gravam os nomes só vale depois, e não para a regra deles", async () => {
            servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1)];
            const gravacao = adiada();
            vi.mocked(confirmarNomes).mockReturnValueOnce(gravacao.promessa);
            const { usuario, cache } = await abrir("?a=2&b=5");
            const painel = await painelDosNomes(UMA);
            await usuario.click(usarELembrar(painel));
            vi.mocked(fetchRegrasQueServem).mockResolvedValue(resposta({ conciliacao: [12], estorno: [21], cancelamento: [] }));
            await recarregar(cache, "regrasQueServem");
            expect(fetchRegrasQueServem).toHaveBeenCalledTimes(2);
            expect(escolhaDe("Regra de estorno")).toHaveTextContent("Por documento");
            expect(rodape()).toBe("Gravando os nomes…");

            await act(async () => gravacao.responder(resposta(NADA_MUDOU)));
            await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Por valor"));
            expect(regraAtual()).toBe("Razão x Saídas");
        });

        it("sem saber se os nomes foram gravados, também pergunta de novo que regras servem", async () => {
            servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1)];
            vi.mocked(confirmarNomes).mockRejectedValueOnce(new Error("Network Error"));
            const { usuario } = await abrir("?a=2&b=5");
            const painel = await painelDosNomes(UMA);
            vi.mocked(fetchRegrasQueServem).mockResolvedValue(resposta({ ...NENHUMA_SERVE, estorno: [21] }));
            await usuario.click(usarELembrar(painel));
            await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Por valor"));
            expect(fetchRegrasQueServem).toHaveBeenCalledTimes(2);
        });

        it("gravados os nomes, pergunta de novo que regras servem, e a resposta pedida antes não vale", async () => {
            servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1)];
            const antiga = adiada();
            const { usuario, cache } = await abrir("?a=2&b=5");
            const painel = await painelDosNomes(UMA);
            vi.mocked(fetchRegrasQueServem).mockReturnValueOnce(antiga.promessa);
            void cache.invalidateQueries({ queryKey: ["regrasQueServem"] });
            await waitFor(() => expect(fetchRegrasQueServem).toHaveBeenCalledTimes(2));
            vi.mocked(fetchRegrasQueServem).mockResolvedValue(resposta({ ...NENHUMA_SERVE, estorno: [21] }));
            await usuario.click(usarELembrar(painel));
            await waitFor(() => expect(escolhaDe("Regra de estorno")).toHaveTextContent("Por valor"));
            await act(async () => antiga.responder(resposta(NENHUMA_SERVE)));
            expect(escolhaDe("Regra de estorno")).toHaveTextContent("Por valor");
        });
    });
});

describe("o formato da base parecida", () => {
    const DO_RAZAO = "Tem as mesmas colunas de Razão 223, 09/2025.";
    const DO_LIVRO = "Tem as mesmas colunas de Livro de Entradas, 09/2025.";
    const da = (b: Base) => servidor.bases.find((x) => x.id === b.id)!;
    /** O lugar de uma base na tela, com tudo o que há embaixo dela. */
    const lugar = (lado: HTMLElement) => opcao(lado, /^11\/2025/).closest("li")!;
    const usarODela = (lado: HTMLElement) => within(lugar(lado)).getByRole("button", { name: "Usar o formato dela" });
    const COPIOU = "3 colunas passaram a ser dinheiro.";

    beforeEach(() => {
        servidor.bases = [
            ...servidor.bases,
            base(6, "CONTABIL", "Razão 223", "09/2025", 10),
            base(7, "FISCAL", "Livro de Entradas", "09/2025", 10),
        ];
        vi.mocked(getBaseParecida).mockImplementation(async (id) => {
            const dela = servidor.bases.find((b) => b.id === id)!;
            const parecida = dela.tipo === "CONTABIL" ? { id: 6, nome: "Razão 223" } : { id: 7, nome: "Livro de Entradas" };
            return resposta({ data: dela.reference_base_id ? null : { ...parecida, periodo: "9/2025" } });
        });
        vi.mocked(patchBase).mockImplementation(async (id, corpo) => {
            servidor.bases = servidor.bases.map((b) => (b.id === id ? { ...b, ...corpo } : b));
            return resposta({ data: {} });
        });
        vi.mocked(reuseMonetaryFlags).mockImplementation(async (_, corpo) =>
            resposta({ success: true, details: [{ baseId: corpo.targetBaseIds![0], updated: 3 }] }),
        );
    });

    it("só pergunta pela base marcada, já lida e sem referência, e a sugestão fica embaixo dela", async () => {
        servidor.bases = servidor.bases.map((b) =>
            b.id === LIVRO_11.id ? { ...b, reference_base_id: 7 } : b.id === LIVRO_10.id ? { ...b, ingest_in_progress: true, ingest_status: "RUNNING" } : b,
        );
        const { usuario } = await abrir("?a=2&b=5&b=4");
        expect(await within(lugar(contabil())).findByText(DO_RAZAO)).toBeInTheDocument();
        expect(vi.mocked(getBaseParecida).mock.calls).toEqual([[2]]);
        await usuario.click(opcao(contabil(), /^10\/2025/));
        await waitFor(() => expect(vi.mocked(getBaseParecida).mock.calls).toEqual([[2], [1]]));
        expect(patchBase).not.toHaveBeenCalled();
        expect(reuseMonetaryFlags).not.toHaveBeenCalled();
    });

    it("a base sem sugestão não ganha nada à vista", async () => {
        vi.mocked(getBaseParecida).mockResolvedValue(resposta({ data: null }));
        await abrir("?a=2&b=5");
        await waitFor(() => expect(getBaseParecida).toHaveBeenCalledTimes(2));
        const semTexto = [...lugar(contabil()).children].filter((filho) => !filho.textContent);
        semTexto.forEach((filho) => expect(filho).not.toHaveAttribute("class", expect.stringMatching(/p[xytb]?-/)));
        expect(within(contabil()).queryByText(/mesmas colunas/)).not.toBeInTheDocument();
    });

    it("no lado que nenhuma etapa usa, não sugere", async () => {
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await usuario.click(etapa("Conciliar as duas bases"));
        await usuario.click(etapa("Separar notas canceladas"));
        expect(within(fiscal()).queryByText(DO_LIVRO)).not.toBeInTheDocument();
        expect(within(contabil()).getByText(DO_RAZAO)).toBeInTheDocument();
    });

    it("copiar numa base não mexe na sugestão da outra, refaz a pergunta dos nomes e das regras, e o foco fica na base", async () => {
        servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
        servidor.rodadas = [rodada()];
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(contabil())).findByText(DO_RAZAO);
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await waitFor(() => expect(conferirNomes).toHaveBeenCalled());
        const [nomes, servem] = [conferirNomes, fetchRegrasQueServem].map((f) => vi.mocked(f).mock.calls.length);

        const foco = vi.spyOn(opcao(fiscal(), /^11\/2025/), "focus");
        await usuario.click(usarODela(fiscal()));
        const dito = await within(lugar(fiscal())).findByText(COPIOU);
        expect(dito.closest("[role=status]")).not.toBeNull();
        expect(screen.getAllByText(COPIOU)).toHaveLength(1);
        expect(within(fiscal()).queryByText(DO_LIVRO)).not.toBeInTheDocument();
        expect(within(lugar(contabil())).getByText(DO_RAZAO)).toBeInTheDocument();
        expect(da(RAZAO_11).reference_base_id).toBeUndefined();
        await waitFor(() => expect(opcao(fiscal(), /^11\/2025/)).toHaveFocus());
        // Com o painel dos nomes no meio, rolar até a caixa tiraria o resultado da vista.
        expect(foco.mock.calls).toEqual([[{ preventScroll: true }]]);
        // Lido com o foco, o resultado seria dito duas vezes.
        expect(opcao(fiscal(), /^11\/2025/)).not.toHaveAccessibleDescription(new RegExp(COPIOU));
        await waitFor(() => expect(vi.mocked(conferirNomes).mock.calls.length).toBeGreaterThan(nomes));
        expect(vi.mocked(fetchRegrasQueServem).mock.calls.length).toBeGreaterThan(servem);
    });

    it("duas cópias ao mesmo tempo: cada base com o seu resultado", async () => {
        const doRazao = adiada();
        vi.mocked(reuseMonetaryFlags).mockImplementation((_, corpo) =>
            corpo.targetBaseIds![0] === 2 ? doRazao.promessa : Promise.reject(recusa(500, { error: "banco ocupado" })),
        );
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(contabil())).findByText(DO_RAZAO);
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await usuario.click(usarODela(contabil()));
        await usuario.click(usarODela(fiscal()));
        expect(await within(lugar(fiscal())).findByRole("alert")).toHaveTextContent(/as marcas de dinheiro não passaram: banco ocupado/);
        expect(within(contabil()).queryByRole("alert")).not.toBeInTheDocument();
        expect(rodape()).toBe("Copiando o formato…");
        await act(async () => doRazao.responder({ data: { details: [{ baseId: 2, updated: 1 }] } }));
        expect(await within(lugar(contabil())).findByText("1 coluna passou a ser dinheiro.")).toBeInTheDocument();
        expect(within(lugar(fiscal())).getByRole("alert")).toBeInTheDocument();
        await waitFor(() => expect(rodape()).toMatch(/^Vai cruzar/));
        // A cópia pela metade se termina ali mesmo.
        vi.mocked(reuseMonetaryFlags).mockResolvedValue(resposta({ details: [{ baseId: 5, updated: 3 }] }));
        await usuario.click(usarODela(fiscal()));
        expect(await within(lugar(fiscal())).findByText(COPIOU)).toBeInTheDocument();
        expect(within(fiscal()).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("Conciliar espera a cópia terminar, também se a base for desmarcada e marcada de novo", async () => {
        const copia = adiada();
        vi.mocked(reuseMonetaryFlags).mockReturnValue(copia.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await usuario.click(usarODela(fiscal()));
        await usuario.click(botao());
        expect(createConciliacao).not.toHaveBeenCalled();
        await waitFor(() => expect(botao()).toHaveAttribute("aria-disabled", "true"));
        expect(rodape()).toBe("Copiando o formato…");

        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        expect(usarODela(fiscal())).toHaveAttribute("aria-disabled", "true");
        await usuario.click(usarODela(fiscal()));
        await act(async () => copia.responder({ data: { details: [{ baseId: 5, updated: 3 }] } }));
        expect(await within(lugar(fiscal())).findByText(COPIOU)).toBeInTheDocument();
        expect(reuseMonetaryFlags).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(botao()).toHaveAttribute("aria-disabled", "false"));
        await usuario.click(botao());
        expect(createConciliacao).toHaveBeenCalledTimes(1);
    });

    it("depois da cópia, repetir o que ficou sem resposta é outro pedido: o de antes foi feito sem as marcas", async () => {
        vi.mocked(createConciliacao).mockRejectedValue(new Error("Network Error"));
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await usuario.click(botao());
        await screen.findByText("Não dá para saber se a conciliação começou.");
        await usuario.click(usarODela(fiscal()));
        await within(lugar(fiscal())).findByText(COPIOU);
        expect(screen.queryByText("Não dá para saber se a conciliação começou.")).not.toBeInTheDocument();
        await waitFor(() => expect(botao()).toHaveAttribute("aria-disabled", "false"));
        await usuario.click(botao());
        const [antes, depois] = pedidos().map((p) => p.identificador);
        expect(depois).not.toBe(antes);
    });

    it("a cópia pela metade não some com o tempo, também na base desmarcada e marcada de novo", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.mocked(reuseMonetaryFlags).mockRejectedValueOnce(recusa(500, { error: "banco ocupado" }));
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await usuario.click(usarODela(fiscal()));
        await within(lugar(fiscal())).findByRole("alert");
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        expect(within(fiscal()).queryByRole("alert")).not.toBeInTheDocument();
        await usuario.click(opcao(fiscal(), /^11\/2025/));
        await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
        expect(within(lugar(fiscal())).getByRole("alert")).toHaveTextContent(/as marcas de dinheiro não passaram/);
        await usuario.click(usarODela(fiscal()));
        expect(await within(lugar(fiscal())).findByText(COPIOU)).toBeInTheDocument();
    });

    it("a cópia feita no painel da base também segura o Conciliar", async () => {
        const copia = adiada();
        vi.mocked(reuseMonetaryFlags).mockReturnValue(copia.promessa);
        const cache = cacheNovo();
        const painel = render(
            <QueryClientProvider client={cache}>
                <PainelFormato base={LIVRO_11} aberto aoFechar={() => {}} />
            </QueryClientProvider>,
        );
        await userEvent.click(await screen.findByRole("radio", { name: "Livro de Entradas", description: "09/2025" }));
        await userEvent.click(screen.getByRole("button", { name: "Usar formato" }));
        await waitFor(() => expect(reuseMonetaryFlags).toHaveBeenCalled());
        painel.unmount();

        const { usuario } = await abrir("?a=2&b=5", cache);
        await usuario.click(botao());
        expect(createConciliacao).not.toHaveBeenCalled();
        expect(rodape()).toBe("Copiando o formato…");
        await act(async () => copia.responder({ data: { details: [{ baseId: 5, updated: 3 }] } }));
        await waitFor(() => expect(botao()).toHaveAttribute("aria-disabled", "false"));
        await usuario.click(botao());
        expect(createConciliacao).toHaveBeenCalledTimes(1);
    });

    it("enquanto a conciliação é enviada, a sugestão espera", async () => {
        const envio = adiada();
        vi.mocked(createConciliacao).mockReturnValue(envio.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        await within(lugar(fiscal())).findByText(DO_LIVRO);
        await usuario.click(botao());
        await waitFor(() => expect(usarODela(fiscal())).toHaveAttribute("aria-disabled", "true"));
        await usuario.click(usarODela(fiscal()));
        expect(patchBase).not.toHaveBeenCalled();
        await act(async () => envio.falhar(recusa(400, { error: "Não serve." })));
        await waitFor(() => expect(usarODela(fiscal())).not.toHaveAttribute("aria-disabled"));
    });

    describe("depois de um Conciliar sem resposta, tentar de novo", () => {
        const SEM_RESPOSTA = "Não dá para saber se a conciliação começou.";
        const semResposta = async () => {
            vi.mocked(createConciliacao).mockRejectedValue(new Error("Network Error"));
            const { usuario } = await abrir("?a=2&b=5");
            await within(lugar(fiscal())).findByText(DO_LIVRO);
            await usuario.click(botao());
            await screen.findByText(SEM_RESPOSTA);
            return usuario;
        };
        const tentarDeNovo = async (usuario: ReturnType<typeof userEvent.setup>) => {
            await waitFor(() => expect(botao()).toHaveAttribute("aria-disabled", "false"));
            await usuario.click(botao());
            await waitFor(() => expect(createConciliacao).toHaveBeenCalledTimes(2));
            const [antes, depois] = pedidos().map((p) => p.identificador);
            return depois === antes ? "o mesmo pedido" : "outro pedido";
        };

        it("é o mesmo pedido se nenhuma coluna mudou", async () => {
            vi.mocked(reuseMonetaryFlags).mockResolvedValue(resposta({ details: [{ baseId: 5, updated: 0 }] }));
            const usuario = await semResposta();
            await usuario.click(usarODela(fiscal()));
            await within(lugar(fiscal())).findByText("Nenhuma coluna mudou.");
            expect(screen.getByText(SEM_RESPOSTA)).toBeInTheDocument();
            expect(await tentarDeNovo(usuario)).toBe("o mesmo pedido");
        });

        it("é outro se não se sabe se as marcas passaram", async () => {
            vi.mocked(reuseMonetaryFlags).mockRejectedValue(new Error("Network Error"));
            const usuario = await semResposta();
            await usuario.click(usarODela(fiscal()));
            await within(lugar(fiscal())).findByRole("alert");
            expect(await tentarDeNovo(usuario)).toBe("outro pedido");
        });

        it("é o mesmo se a cópia foi numa base que não estava nele", async () => {
            const usuario = await semResposta();
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            const daOutra = opcao(fiscal(), /^10\/2025/).closest("li")!;
            await usuario.click(await within(daOutra).findByRole("button", { name: "Usar o formato dela" }));
            await within(daOutra).findByText(COPIOU);
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            expect(await tentarDeNovo(usuario)).toBe("o mesmo pedido");
        });
    });

    it("com o painel dos nomes, a sugestão vem embaixo dele, e gravar uma coisa espera a outra", async () => {
        vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [PERIODO])] }));
        vi.mocked(getBaseColumns).mockResolvedValue(resposta({ data: [{ col_index: 0, letra: "A", excel_name: "Período", sqlite_name: "per_odo" }] }));
        const copia = adiada();
        vi.mocked(reuseMonetaryFlags).mockReturnValue(copia.promessa);
        const gravacao = adiada();
        vi.mocked(confirmarNomes).mockReturnValue(gravacao.promessa);
        const { usuario } = await abrir("?a=2&b=5");
        const painel = await painelDosNomes("1 coluna mudou de nome nesta base");
        const frase = await within(lugar(fiscal())).findByText(DO_LIVRO);
        expect(painel.compareDocumentPosition(frase) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        await usuario.click(usarODela(fiscal()));
        await waitFor(() => expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "true"));
        await usuario.click(usarELembrar(painel));
        expect(confirmarNomes).not.toHaveBeenCalled();
        await act(async () => copia.responder({ data: { details: [{ baseId: 5, updated: 3 }] } }));
        await within(lugar(fiscal())).findByText(COPIOU);

        await waitFor(() => expect(usarELembrar(painel)).toHaveAttribute("aria-disabled", "false"));
        await usuario.click(usarELembrar(painel));
        await waitFor(() => expect(rodape()).toBe("Gravando os nomes…"));
        expect(usarODela(contabil())).toHaveAttribute("aria-disabled", "true");
        await usuario.click(usarODela(contabil()));
        expect(patchBase).toHaveBeenCalledTimes(1);
        await act(async () => gravacao.responder(resposta(NADA_MUDOU)));
    });
});

describe("montar a regra pelos dados", () => {
    const PROPOSTA: Proposta = {
        bases: { a: { id: 2, nome: "Razão 223", periodo: "11/2025", leituras: 1 }, b: { id: 5, nome: "Livro de Entradas", periodo: "11/2025", leituras: 1 } },
        aviso: null,
        nome: "Razão 223 × Livro de Entradas",
        chave: [{ a: "nota", b: "n_nota", tituloA: "Nota", tituloB: "Nº da nota", principal: true }],
        contagem: { notasA: 900, emComum: 890, linhasA: 1034, linhasB: 1024, perdidas: 0 },
        valor: {
            clara: true,
            naChave: false,
            opcoes: [{ a: "valor", b: "vl_icms_st", tituloA: "Valor", tituloB: "VL_ICMS_ST", iguaisA: [], iguaisB: [], batem: 880, trocado: 0, inverter: false }],
        },
        cancelamento: { coluna: "cancelada", titulo: "Cancelada", valores: [{ valor: "N", linhas: 1000 }, { valor: "S", linhas: 24 }], cancelado: "S" },
        estorno: {
            estornoC: "estorno_c_",
            documento: "documento",
            soma: "valor",
            titulos: { estornoC: "Estorno c/", documento: "Documento", soma: "Valor" },
            citados: 0,
            comPar: 0,
            marcada: false,
        },
    };
    const chaves = {
        chaves_contabil: { CHAVE_1: ["nota", "periodo"] },
        chaves_fiscal: { CHAVE_1: ["n_nota", "periodo"] },
        coluna_conciliacao_contabil: "valor",
        coluna_conciliacao_fiscal: "vl_icms_st",
    };
    const MONTAR = "Montar regra pelos dados";
    const OUTRA = "Montar outra pelos dados";
    const convite = (rotulo: string) => within(regras()).queryByRole("button", { name: rotulo });
    const criarRegra = () => within(regras()).queryByRole("link", { name: "Criar regra de conciliação" });
    const semConvite = () => [MONTAR, OUTRA].forEach((rotulo) => expect(convite(rotulo)).not.toBeInTheDocument());
    const painel = () => screen.findByRole("dialog");
    const salvarEUsar = async (usuario: ReturnType<typeof userEvent.setup>) => {
        await usuario.click(await screen.findByRole("button", { name: "Salvar e usar" }));
    };
    const fechou = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const faltando = (coluna: string): ColunaComOutroNome => ({ ...VALOR, coluna, titulo: coluna });

    beforeEach(() => {
        servidor.conciliacao = [{ ...regra(10, "Razão x Livro"), ...chaves }];
        let pedidas = 0;
        vi.mocked(comecarBusca).mockImplementation(async () => resposta({ id: String(++pedidas) }));
        vi.mocked(lerBusca).mockResolvedValue(resposta({ estado: "pronta", etapa: null, proposta: PROPOSTA, erro: null }));
        vi.mocked(cancelarBusca).mockResolvedValue(undefined);
        vi.mocked(getBaseColumns).mockResolvedValue(resposta({ data: [] }));
        vi.mocked(salvarSugestao).mockImplementation(async () => {
            servidor.conciliacao = [...servidor.conciliacao, { ...regra(77, "Regra montada"), ...chaves }];
            servidor.cancelamento = [...servidor.cancelamento, regra(78, "Cancelada montada", 1)];
            return resposta({ conciliacao: 77, estorno: null, cancelamento: 78 });
        });
    });

    describe("o convite", () => {
        it("sem regra, vem em destaque ao lado de Criar regra, e só com uma base lida de cada lado", async () => {
            servidor.conciliacao = [];
            const { usuario } = await abrir("?a=2");
            semConvite();
            expect(criarRegra()).toBeInTheDocument();
            await usuario.click(opcao(fiscal(), /^11\/2025/));
            expect(convite(MONTAR)).toBeInTheDocument();
            expect(criarRegra()).toBeInTheDocument();
            await usuario.click(opcao(contabil(), /^11\/2025/));
            semConvite();
            expect(criarRegra()).toBeInTheDocument();
        });

        it.each([
            { so: "estorno", outra: "Marcar estornos", vazio: fiscal, cheio: contabil, busca: "?a=2", manda: { basesContabeis: [2], basesFiscais: [] }, linhas: "marcar estornos em 1.034 linhas contábeis", naoUsa: "Só marcar estornos não usa a base fiscal. Marque uma base para montar a regra de conciliação pelos dados." },
            { so: "cancelamento", outra: "Separar notas canceladas", vazio: contabil, cheio: fiscal, busca: "?b=5", manda: { basesContabeis: [], basesFiscais: [5] }, linhas: "separar notas canceladas em 1.024 linhas fiscais", naoUsa: "Só separar notas canceladas não usa a base contábil. Marque uma base para montar a regra de conciliação pelos dados." },
        ])("sem regra de conciliação e só com a de $so, dá para marcar o outro lado, que não vai no pedido", async ({ so, outra, vazio, cheio, busca, manda, linhas, naoUsa }) => {
            servidor.conciliacao = [];
            servidor[so === "estorno" ? "cancelamento" : "estorno"] = [];
            const { usuario } = await abrir(busca);
            expect(etapa(outra)).toBeChecked();
            expect(opcao(cheio(), /^11\/2025/)).toBeChecked();
            semConvite();
            expect(within(vazio()).getByRole("button", { name: /Importar base/ })).toBeEnabled();
            await usuario.click(opcao(vazio(), /^11\/2025/));
            await usuario.click(opcao(vazio(), /^10\/2025/));
            expect(convite(MONTAR)).toBeInTheDocument();
            // A tela não diz que elas entram.
            expect(screen.getByText(naoUsa)).toBeInTheDocument();
            expect(screen.queryByText(/entram juntas/)).not.toBeInTheDocument();
            expect(rodape()).toBe(`Vai ${linhas}.`);
            await usuario.click(botao());
            expect(pedido()).toMatchObject({ etapas: [so], ...manda });
        });

        it.each<[string, Partial<Base>]>([
            ["sendo lida pela primeira vez", { tabela_sqlite: null, ingest_in_progress: true, ingest_status: "RUNNING" }],
            ["sendo lida de novo", { ingest_in_progress: true, ingest_status: "RUNNING" }],
        ])("a base %s não basta", async (_, campos) => {
            servidor.bases = [RAZAO_11, { ...LIVRO_11, ...campos }, LIVRO_10];
            const { usuario } = await abrir("?a=2&b=5");
            semConvite();
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            expect(convite(OUTRA)).toBeInTheDocument();
        });

        it("com regra, é só o elo, e some com a etapa desmarcada", async () => {
            const { usuario } = await abrir("?a=2&b=5");
            expect(convite(OUTRA)).toBeInTheDocument();
            expect(convite(MONTAR)).not.toBeInTheDocument();
            await usuario.click(etapa("Conciliar as duas bases"));
            semConvite();
        });

        it("a única regra não acha mais da metade das colunas: destaque, e ela continua escolhida", async () => {
            // Das seis: três da fiscal e uma da contábil.
            vi.mocked(conferirNomes).mockResolvedValue(
                resposta({ bases: [nomesDe(RAZAO_11, [faltando("nota")]), nomesDe(LIVRO_11, ["n_nota", "periodo", "vl_icms_st"].map(faltando))], impedimentos: [] }),
            );
            await abrir("?a=2&b=5");
            await waitFor(() => expect(convite(MONTAR)).toBeInTheDocument());
            expect(convite(OUTRA)).not.toBeInTheDocument();
            expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Razão x Livro");
        });

        it("mais da metade é das colunas distintas da regra, dos dois lados", () => {
            const daRegra: ConfigConciliacao = { id: 10, base_contabil_id: 2, base_fiscal_id: 5, ...chaves };
            const conferencia = (...bases: NomesDaBase[]): ConferenciaDeNomes => ({ bases, impedimentos: [] });
            const tres = ["n_nota", "periodo", "vl_icms_st"].map(faltando);
            const razao = (campos: Partial<ColunaComOutroNome>) => nomesDe(RAZAO_11, [{ ...faltando("nota"), ...campos }]);
            const naoE = (...bases: NomesDaBase[]) => naoEDestasBases(conferencia(...bases), daRegra);
            // Três de seis é a metade, também se faltam em duas bases do mesmo lado.
            expect(naoE(nomesDe(LIVRO_10, tres), nomesDe(LIVRO_11, tres))).toBe(false);
            expect(naoE(nomesDe(LIVRO_11, tres), razao({}))).toBe(true);
            expect(naoE(nomesDe(LIVRO_11, tres), razao({ situacao: "reconhecida" }))).toBe(false);
            expect(naoE(nomesDe(LIVRO_11, tres), razao({ regras: ["estorno"] }))).toBe(false);
            // O servidor diz a coluna de origem, que pode não ser a da regra.
            expect(naoE(nomesDe(LIVRO_11, tres), razao({ coluna: "a_origem" }))).toBe(true);
            expect(naoEDestasBases(undefined, daRegra)).toBe(false);
            expect(naoEDestasBases(conferencia(razao({})), undefined)).toBe(false);
        });

        it.each([
            ["ABS", "abs_valor", "abs_vl_icms_st"],
            ["Inverter", "inverter_a_valor", "inverter_vl_icms_st"],
        ])("a coluna de valor %s que falta conta, pela origem", (_, a, b) => {
            const semTodas = (nota: string, valor: string) => [nota, valor].map(faltando);
            const daRegra = (chaveA: string[], chaveB: string[]): ConfigConciliacao => ({
                id: 10,
                base_contabil_id: 2,
                base_fiscal_id: 5,
                chaves_contabil: { CHAVE_1: chaveA },
                chaves_fiscal: { CHAVE_1: chaveB },
                coluna_conciliacao_contabil: a,
                coluna_conciliacao_fiscal: b,
            });
            const conferencia = (...bases: NomesDaBase[]): ConferenciaDeNomes => ({ bases, impedimentos: [] });
            const simples = daRegra(["nota"], ["n_nota"]);
            expect(naoEDestasBases(conferencia(nomesDe(RAZAO_11, semTodas("nota", "valor")), nomesDe(LIVRO_11, semTodas("n_nota", "vl_icms_st"))), simples)).toBe(true);
            // Só os valores faltam: metade.
            expect(naoEDestasBases(conferencia(nomesDe(RAZAO_11, [faltando("valor")]), nomesDe(LIVRO_11, [faltando("vl_icms_st")])), simples)).toBe(false);
            // Com a origem também na chave, as duas são uma: faltam três de quatro, e não de seis.
            const comAOrigem = daRegra(["nota", "valor"], ["n_nota", "vl_icms_st"]);
            expect(naoEDestasBases(conferencia(nomesDe(RAZAO_11, semTodas("nota", "valor")), nomesDe(LIVRO_11, [faltando("n_nota")])), comAOrigem)).toBe(true);
        });

        it("enquanto os nomes são conferidos de novo, o destaque fica como estava", async () => {
            const nenhuma = { bases: [nomesDe(RAZAO_11, [faltando("nota")]), nomesDe(LIVRO_11, ["n_nota", "periodo", "vl_icms_st"].map(faltando))], impedimentos: [] };
            vi.mocked(conferirNomes).mockResolvedValue(resposta(nenhuma));
            servidor.conciliacao = [...servidor.conciliacao, { ...regra(11, "Outra regra"), ...chaves }];
            const { usuario } = await abrir("?a=2&b=5");
            await escolher(usuario, "Regra de conciliação", "Razão x Livro");
            await waitFor(() => expect(convite(MONTAR)).toBeInTheDocument());

            const nova = adiada();
            vi.mocked(conferirNomes).mockReturnValue(nova.promessa);
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            expect(convite(MONTAR)).toBeInTheDocument();
            await act(async () => nova.responder(resposta(NADA_MUDOU)));
            await waitFor(() => expect(convite(OUTRA)).toBeInTheDocument());

            // O elo também espera, e de outra regra não se sabe nada.
            const terceira = adiada();
            vi.mocked(conferirNomes).mockReturnValue(terceira.promessa);
            await usuario.click(opcao(contabil(), /^10\/2025/));
            expect(convite(OUTRA)).toBeInTheDocument();
            await act(async () => terceira.responder(resposta(nenhuma)));
            await waitFor(() => expect(convite(MONTAR)).toBeInTheDocument());
            vi.mocked(conferirNomes).mockReturnValue(adiada().promessa);
            await escolher(usuario, "Regra de conciliação", "Outra regra");
            expect(convite(OUTRA)).toBeInTheDocument();
        });

        describe("sem resposta nova, o destaque de antes não vale", () => {
            const emDestaque = async () => {
                vi.mocked(conferirNomes).mockResolvedValue(
                    resposta({ bases: [nomesDe(RAZAO_11, [faltando("nota")]), nomesDe(LIVRO_11, ["n_nota", "periodo", "vl_icms_st"].map(faltando))], impedimentos: [] }),
                );
                const tela = await abrir("?a=2&b=5");
                await waitFor(() => expect(convite(MONTAR)).toBeInTheDocument());
                return tela;
            };

            it("a conferência das outras bases falha", async () => {
                const { usuario } = await emDestaque();
                vi.mocked(conferirNomes).mockRejectedValue(recusa(400, { error: "Não deu." }));
                await usuario.click(opcao(fiscal(), /^10\/2025/));
                await usuario.click(opcao(fiscal(), /^11\/2025/));
                await waitFor(() => expect(convite(OUTRA)).toBeInTheDocument());
            });

            it("falta escolher outra regra, e nada é conferido", async () => {
                servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1)];
                const { usuario } = await emDestaque();
                await usuario.click(etapa("Marcar estornos"));
                for (const lado of [contabil(), fiscal()]) {
                    await usuario.click(opcao(lado, /^10\/2025/));
                    await usuario.click(opcao(lado, /^11\/2025/));
                }
                expect(rodape()).toBe("Falta escolher a regra de estorno.");
                expect(convite(OUTRA)).toBeInTheDocument();
            });

            it("a regra é corrigida em outra janela, e a conferência dela falha", async () => {
                const { cache } = await emDestaque();
                vi.mocked(conferirNomes).mockRejectedValue(recusa(400, { error: "Não deu." }));
                servidor.conciliacao = [{ ...regra(10, "Razão x Livro"), ...chaves, coluna_conciliacao_fiscal: "valor_do_icms_st" }];
                await recarregar(cache, "configsConciliacao");
                await waitFor(() => expect(convite(OUTRA)).toBeInTheDocument());
            });
        });

        it("só um nome a confirmar: o elo, e o painel dos nomes continua", async () => {
            vi.mocked(conferirNomes).mockResolvedValue(resposta(NOMES));
            await abrir("?a=2&b=5");
            await painelDosNomes();
            expect(convite(OUTRA)).toBeInTheDocument();
            expect(convite(MONTAR)).not.toBeInTheDocument();
        });

        it("espera enquanto se gravam os nomes", async () => {
            const gravacao = adiada();
            vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [PERIODO])] }));
            vi.mocked(confirmarNomes).mockReturnValue(gravacao.promessa);
            const { usuario } = await abrir("?a=2&b=5");
            await usuario.click(usarELembrar(await painelDosNomes("1 coluna mudou de nome nesta base")));
            expect(convite(OUTRA)).toHaveAttribute("aria-disabled", "true");
            await usuario.click(convite(OUTRA)!);
            expect(comecarBusca).not.toHaveBeenCalled();
            await act(async () => gravacao.responder(resposta(NADA_MUDOU)));
            await usuario.click(convite(OUTRA)!);
            expect(comecarBusca).toHaveBeenCalledTimes(1);
        });
    });

    describe("Salvar e usar", () => {
        it("sem regra nenhuma: ela fica escolhida, nada é conciliado, e o foco e o recado ficam no lugar dela", async () => {
            servidor.conciliacao = [];
            servidor.cancelamento = [];
            const { usuario } = await abrir("?a=2&b=5");
            await usuario.click(convite(MONTAR)!);
            await painel();
            expect(comecarBusca).toHaveBeenCalledWith({ a: [2], b: [5] });
            await salvarEUsar(usuario);
            await fechou();
            expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Regra montada");
            expect(escolhaDe("Regra de cancelamento")).toHaveTextContent("Cancelada montada");
            await waitFor(() => expect(convite(OUTRA)).toHaveFocus());
            expect(convite(OUTRA)).toHaveAccessibleDescription("Regra montada. Regra salva e escolhida");
            expect(createConciliacao).not.toHaveBeenCalled();
            expect(rodape()).toBe("Vai cruzar 1.034 linhas contábeis com 1.024 fiscais.");
        });

        it("mantém bases, nome e mapeamento, e troca as regras do pedido", async () => {
            servidor.mapeamento = [regra(40, "Entradas para Razão"), regra(41, "Outro")];
            const { usuario } = await abrir("?a=2&a=1&b=5");
            await usuario.type(nome(), "x");
            await usuario.clear(nome());
            await usuario.type(nome(), "Meu nome");
            await usuario.click(screen.getByRole("button", { name: /Mapeamento do Comparativo/ }));
            await escolher(usuario, "Mapeamento do Comparativo", "Outro");
            await usuario.click(convite(OUTRA)!);
            expect(comecarBusca).toHaveBeenCalledWith({ a: [2, 1], b: [5] });
            await salvarEUsar(usuario);
            await fechou();
            expect(createConciliacao).not.toHaveBeenCalled();
            await usuario.click(botao());
            expect(pedido()).toEqual({
                nome: "Meu nome",
                etapas: ["cancelamento", "conciliacao"],
                configConciliacaoId: 77,
                configEstornoId: null,
                configCancelamentoId: 78,
                configMapeamentoId: 41,
                basesContabeis: [1, 2],
                basesFiscais: [5],
            });
        });

        it("o estorno desmarcado na proposta fica desmarcado, também ao sair e voltar", async () => {
            const { usuario } = await abrir("?a=2&b=5");
            expect(etapa("Marcar estornos")).toBeChecked();
            await usuario.click(convite(OUTRA)!);
            await salvarEUsar(usuario);
            await fechou();
            const comoFicou = () => {
                expect(etapa("Marcar estornos")).toBeEnabled();
                expect(etapa("Marcar estornos")).not.toBeChecked();
                expect(etapa("Separar notas canceladas")).toBeChecked();
                expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Regra montada");
                expect(escolhaDe("Regra de cancelamento")).toHaveTextContent("Cancelada montada");
            };
            comoFicou();
            await sairEVoltar(usuario, () => usuario.click(within(contabil()).getByRole("button", { name: "Importar base contábil" })));
            comoFicou();
        });

        describe("a etapa que a proposta não traz", () => {
            const semCancelamento = () => {
                vi.mocked(lerBusca).mockResolvedValue(resposta({ estado: "pronta", etapa: null, proposta: { ...PROPOSTA, cancelamento: null }, erro: null }));
                vi.mocked(salvarSugestao).mockImplementation(async () => {
                    servidor.conciliacao = [...servidor.conciliacao, { ...regra(77, "Regra montada"), ...chaves }];
                    return resposta({ conciliacao: 77, estorno: null, cancelamento: null });
                });
            };
            const montar = async (usuario: ReturnType<typeof userEvent.setup>) => {
                await usuario.click(convite(OUTRA)!);
                await salvarEUsar(usuario);
                await fechou();
            };

            it("marcada, continua marcada e com a regra de antes; a que veio desmarcada desmarca", async () => {
                semCancelamento();
                const { usuario } = await abrir("?a=2&b=5");
                await montar(usuario);
                expect(etapa("Separar notas canceladas")).toBeChecked();
                expect(etapa("Marcar estornos")).not.toBeChecked();
                await usuario.click(botao());
                expect(pedido()).toMatchObject({
                    etapas: ["cancelamento", "conciliacao"],
                    configConciliacaoId: 77,
                    configEstornoId: null,
                    configCancelamentoId: 30,
                });
            });

            it("desmarcada, continua desmarcada", async () => {
                semCancelamento();
                const { usuario } = await abrir("?a=2&b=5");
                await usuario.click(etapa("Separar notas canceladas"));
                await montar(usuario);
                expect(etapa("Separar notas canceladas")).not.toBeChecked();
                expect(escolhaDe("Regra de cancelamento")).toHaveTextContent("Notas canceladas");
            });

            it("continua seguindo as bases", async () => {
                semCancelamento();
                servidor.cancelamento = [regra(30, "Notas canceladas", 1), regra(31, "Canceladas da filial", 1)];
                servidor.rodadas = [rodada({ etapas: ["cancelamento", "conciliacao"], config_cancelamento_id: 30 })];
                vi.mocked(fetchRegrasQueServem).mockImplementation(async (_, b) => resposta({ ...NENHUMA_SERVE, cancelamento: b.includes(4) ? [31] : [30] }));
                const { usuario } = await abrir("?a=2&b=5");
                await montar(usuario);
                expect(escolhaDe("Regra de cancelamento")).toHaveTextContent("Notas canceladas");
                await usuario.click(opcao(fiscal(), /^10\/2025/));
                await waitFor(() => expect(escolhaDe("Regra de cancelamento")).toHaveTextContent("Canceladas da filial"));
                expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Regra montada");
            });

            it.each([
                ["não se perde", false],
                ["não se perde nem se a tela não conferia os nomes ao salvar, também depois de sair e voltar", true],
            ])("o nome já escolhido para a regra dela %s", async (_, semConferir) => {
                semCancelamento();
                if (semConferir) servidor.estorno = [regra(20, "Por documento", 1), regra(21, "Por valor", 1)];
                const situacao: ColunaComOutroNome = { ...VALOR, coluna: "situacao", titulo: "Situação", papel: "cancelamento", regras: ["cancelamento"], dinheiro: false };
                vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [VALOR, situacao])] }));
                vi.mocked(getBaseColumns).mockResolvedValue(
                    resposta({ data: [{ col_index: 1, letra: "B", excel_name: "Valor do ICMS ST", sqlite_name: "valor_do_icms_st" }, { col_index: 2, letra: "C", excel_name: "Status", sqlite_name: "status" }] }),
                );
                const { usuario } = await abrir("?a=2&b=5");
                const antes = await painelDosNomes();
                await escolherColuna(usuario, antes, "VL_ICMS_ST", "Valor do ICMS ST");
                await escolherColuna(usuario, antes, "Situação", "Status");
                if (semConferir) {
                    await usuario.click(etapa("Marcar estornos"));
                    await sairEVoltar(usuario, () => usuario.click(within(contabil()).getByRole("button", { name: "Importar base contábil" })));
                    expect(rodape()).toBe("Falta escolher a regra de estorno.");
                    semPainel();
                }
                await montar(usuario);
                await waitFor(() => expect(vi.mocked(conferirNomes).mock.lastCall![0].configConciliacaoId).toBe(77));
                const depois = await painelDosNomes();
                expect(campoDe(depois, "Situação")).toHaveTextContent("Status");
                expect(campoDe(depois, "VL_ICMS_ST")).toHaveTextContent("Escolha a coluna de valor");
            });
        });

        it("uma resposta atrasada de que regras servem não troca a regra salva", async () => {
            servidor.conciliacao = [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")];
            const servem = adiada();
            vi.mocked(fetchRegrasQueServem).mockReturnValue(servem.promessa);
            const { usuario } = await abrir("?a=2&b=5");
            await waitFor(() => expect(fetchRegrasQueServem).toHaveBeenCalled());
            await usuario.click(convite(OUTRA)!);
            await salvarEUsar(usuario);
            await fechou();
            await act(async () => servem.responder(resposta({ conciliacao: [11], estorno: [20], cancelamento: [30] })));
            expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Regra montada");
            // Nem as bases que a pessoa marcar depois.
            await usuario.click(opcao(fiscal(), /^10\/2025/));
            expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Regra montada");
            expect(escolhaDe("Regra de cancelamento")).toHaveTextContent("Cancelada montada");
            expect(etapa("Marcar estornos")).not.toBeChecked();
            expect(screen.queryByText("Regra salva e escolhida")).not.toBeInTheDocument();
        });

        it("as respostas dadas aos nomes da regra de antes não passam para a nova", async () => {
            vi.mocked(conferirNomes).mockResolvedValue(resposta({ ...NOMES, bases: [nomesDe(LIVRO_11, [VALOR])] }));
            vi.mocked(getBaseColumns).mockResolvedValue(
                resposta({ data: [{ col_index: 1, letra: "B", excel_name: "Valor do ICMS ST", sqlite_name: "valor_do_icms_st" }] }),
            );
            const UMA = "1 coluna mudou de nome nesta base";
            const { usuario } = await abrir("?a=2&b=5");
            await escolherColuna(usuario, await painelDosNomes(UMA), "VL_ICMS_ST", "Valor do ICMS ST");
            await usuario.click(botao());
            expect(within(await painelDosNomes(UMA)).getByRole("alert")).toBeInTheDocument();
            await usuario.click(convite(OUTRA)!);
            await salvarEUsar(usuario);
            await fechou();
            await waitFor(() => expect(vi.mocked(conferirNomes).mock.lastCall![0].configConciliacaoId).toBe(77));
            const novo = await painelDosNomes(UMA);
            expect(campoDe(novo, "VL_ICMS_ST")).toHaveTextContent("Escolha a coluna de valor");
            expect(within(novo).queryByRole("alert")).not.toBeInTheDocument();
        });

        it("se a regra não vem na lista, ou a lista não vem, o painel diz, e tentar de novo não cria outra", async () => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            vi.mocked(salvarSugestao).mockResolvedValue(resposta({ conciliacao: 77, estorno: null, cancelamento: null }));
            const { usuario } = await abrir("?a=2&b=5");
            await usuario.click(convite(OUTRA)!);
            await salvarEUsar(usuario);
            const NAO_DEU = "A regra foi salva, mas não deu para usar nesta conciliação.";
            const dialogo = await painel();
            expect(await within(dialogo).findByText(NAO_DEU)).toBeInTheDocument();

            servidor.conciliacao = [...servidor.conciliacao, { ...regra(77, "Regra montada"), ...chaves }];
            vi.mocked(fetchConfigsCancelamento).mockRejectedValueOnce(recusa(500, {}));
            await usuario.click(within(dialogo).getByRole("button", { name: "Tentar de novo" }));
            expect(await within(dialogo).findByText(NAO_DEU)).toBeInTheDocument();

            await usuario.click(within(dialogo).getByRole("button", { name: "Tentar de novo" }));
            await fechou();
            expect(salvarSugestao).toHaveBeenCalledTimes(1);
            expect(escolhaDe("Regra de conciliação")).toHaveTextContent("Regra montada");
            expect(etapa("Separar notas canceladas")).not.toBeChecked();
        });
    });

    describe("enquanto procura", () => {
        beforeEach(() => {
            vi.mocked(lerBusca).mockResolvedValue(resposta({ estado: "procurando", etapa: "Procurando a ligação entre as bases", proposta: null, erro: null }));
        });

        it("Conciliar fecha o painel e cancela a busca, mesmo se o pedido demorar", async () => {
            vi.mocked(createConciliacao).mockReturnValue(adiada().promessa);
            const { usuario } = await abrir("?a=2&b=5");
            const conciliar = botao();
            await usuario.click(convite(OUTRA)!);
            await within(await painel()).findByText("Procurando a ligação entre as bases");
            // O painel cobre a tela: só por código.
            fireEvent.submit(conciliar.closest("form")!);
            await fechou();
            expect(createConciliacao).toHaveBeenCalledTimes(1);
            expect(vi.mocked(cancelarBusca).mock.calls).toEqual([["1"]]);
            expect(convite(OUTRA)).toHaveAttribute("aria-disabled", "true");
        });

        it("sair da tela cancela a busca", async () => {
            const { usuario } = await abrir("?a=2&b=5");
            const voltar = screen.getByRole("button", { name: "Voltar do navegador" });
            await usuario.click(convite(OUTRA)!);
            await within(await painel()).findByText("Procurando a ligação entre as bases");
            fireEvent.click(voltar);
            expect(await screen.findByText("Outra tela")).toBeInTheDocument();
            expect(vi.mocked(cancelarBusca).mock.calls).toEqual([["1"]]);
        });
    });
});
