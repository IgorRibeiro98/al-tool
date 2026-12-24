import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import Conciliacoes from "@/pages/conciliacoes/Conciliacoes";
import { fetchBases, ingestBase } from "@/services/baseService";
import { fetchConciliacoes, fetchPendencias } from "@/services/conciliacaoService";
import { fetchLicenseStatus } from "@/services/licenseService";

vi.mock("@/services/baseService");
vi.mock("@/services/conciliacaoService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn() } }));

/** Uma base que acabou de chegar, pronta para ler. */
const chegou = (id: number, nome: string, campos: Partial<Base> = {}): Base => ({
    id,
    tipo: "CONTABIL",
    nome,
    periodo: "12/2025",
    periodoChave: "2025-12",
    tabela_sqlite: null,
    conversion_status: "READY",
    rowCount: null,
    ingest_status: null,
    ingest_in_progress: false,
    ingest_job: null,
    ...campos,
});
const lida = (id: number, nome: string, job = id) => chegou(id, nome, { ...LIDA, ingest_job: { id: job, base_id: id, status: "DONE" } });
const LIDA: Partial<Base> = { ingest_status: "DONE", ingest_in_progress: false, tabela_sqlite: "base_v1", rowCount: 283 };

let servidor: { bases: Base[]; proximo: number };
const resposta = (data: unknown) => ({ data }) as never;
const mudar = (id: number, campos: Partial<Base>) => {
    servidor.bases = servidor.bases.map((b) => (b.id === id ? { ...b, ...campos } : b));
};
const jobDe = (id: number, status: JobStatus, erro?: string): Partial<Base> => ({
    ingest_status: status,
    ingest_in_progress: status === "PENDING" || status === "RUNNING",
    ingest_job: { id: servidor.bases.find((b) => b.id === id)?.ingest_job?.id ?? 0, base_id: id, status, erro },
});
const terminar = (id: number) => mudar(id, { ...jobDe(id, "DONE"), ...LIDA });
const falhar = (id: number, erro?: string) => mudar(id, jobDe(id, "FAILED", erro));

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    servidor = { bases: [], proximo: 100 };
    vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta({ status: "active", expiresAt: null }));
    vi.mocked(fetchBases).mockImplementation(async () => resposta({ data: servidor.bases, total: servidor.bases.length }));
    vi.mocked(ingestBase).mockImplementation(async (id) => {
        mudar(id, { ingest_status: "PENDING", ingest_in_progress: true, ingest_job: { id: servidor.proximo++, base_id: id, status: "PENDING" } });
        return resposta({});
    });
});
afterEach(() => {
    vi.useRealTimers();
});

const enviadas = () => vi.mocked(ingestBase).mock.calls.map(([id]) => id);
const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** O bastante para a consulta seguinte, enquanto algo é lido. */
const proximaConsulta = () => passar(2100);

function Preferencia() {
    const [ligada, mudarLeitura] = useLeituraAutomatica();
    return <button onClick={() => mudarLeitura(!ligada)}>{ligada ? "Desligar" : "Ligar"}</button>;
}

/** O app aberto em `rota`, com telas que não sabem de leitura nenhuma. */
async function abrir(rota = "/regras", estrito = false) {
    const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
    const app = (
        <QueryClientProvider client={cache}>
            <MemoryRouter initialEntries={[rota]}>
                <Preferencia />
                <Link to="/bases">Ir para a lista</Link>
                <Link to="/regras">Ir para outra tela</Link>
                <Routes>
                    <Route element={<Layout />}>
                        <Route index element={<Conciliacoes />} />
                        <Route path="*" element={<p>Uma tela</p>} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
    render(estrito ? <StrictMode>{app}</StrictMode> : app);
    await passar(0);
    return { usuario: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }), cache };
}
/** A lista de bases mudou por algo feito no app, como importar. */
const atualizar = async (cache: QueryClient) => {
    await act(() => cache.invalidateQueries({ queryKey: ["bases"] }));
    await passar(0);
};

// ---------------------------------------------------------------- mandar ler

it.each(["/regras", "/bases", "/bases/new", "/conciliacoes/new"])("lê cada base que chega, uma vez e na ordem em que chegaram, com o app em %s", async (rota) => {
    servidor.bases = [chegou(3, "C"), chegou(2, "B"), lida(1, "A")];
    const { cache } = await abrir(rota);
    expect(enviadas()).toEqual([2, 3]);
    await proximaConsulta();
    servidor.bases = [chegou(4, "D"), ...servidor.bases];
    await atualizar(cache);
    expect(enviadas()).toEqual([2, 3, 4]);
    terminar(2);
    falhar(3);
    await proximaConsulta();
    await proximaConsulta();
    expect(enviadas()).toEqual([2, 3, 4]);
});

it("diz ao servidor que ninguém pediu: se outra janela já leu a base, é ele quem recusa", async () => {
    servidor.bases = [chegou(1, "A")];
    vi.mocked(ingestBase).mockImplementation(async () => {
        terminar(1); // lida por outra janela depois da consulta desta
        return resposta({ jobId: 7, status: "DONE" });
    });
    await abrir();
    expect(vi.mocked(ingestBase).mock.calls).toEqual([[1, { automatica: true }]]);
    await passar(10_000);
    expect(enviadas()).toEqual([1]);
});

it("a que outra janela excluiu não é uma falha: lê as outras, com a opção ligada, e não diz nada", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B"), chegou(3, "C")];
    vi.mocked(ingestBase).mockImplementationOnce(async () => {
        servidor.bases = servidor.bases.filter((b) => b.id !== 1);
        throw Object.assign(new Error("HTTP 404"), { response: { status: 404, data: { error: "Base not found" } } });
    });
    const { cache } = await abrir();
    expect(enviadas()).toEqual([1, 2, 3]);
    expect(cache.getQueryData<Base[]>(["bases"])?.map((b) => b.id)).toEqual([2, 3]);
    expect(screen.getByRole("button", { name: "Desligar" })).toBeInTheDocument();
    terminar(2);
    terminar(3);
    await proximaConsulta();
    await passar(0);
    expect(vi.mocked(toast.success).mock.calls).toEqual([["2 arquivos lidos"]]);
    for (const aviso of [toast.error, toast.warning, toast.info, toast.message]) expect(aviso).not.toHaveBeenCalled();
    expect(enviadas()).toEqual([1, 2, 3]);
});

it("não insiste na que falhou, nem na que já estava com falha ao abrir", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B", { ingest_status: "FAILED", ingest_job: { id: 9, base_id: 2, status: "FAILED" } })];
    const { cache } = await abrir();
    falhar(1);
    await proximaConsulta();
    await atualizar(cache);
    expect(enviadas()).toEqual([1]);
});

it("desligada, não lê nada; ao ligar, lê o que espera", async () => {
    localStorage.setItem("autoIngestEnabled", "false");
    servidor.bases = [chegou(1, "A")];
    const { usuario } = await abrir();
    expect(ingestBase).not.toHaveBeenCalled();
    await usuario.click(screen.getByRole("button", { name: "Ligar" }));
    await waitFor(() => expect(enviadas()).toEqual([1]));
});

it("se mandar ler falha, desliga a opção e avisa uma vez só, mesmo com várias esperando", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B"), chegou(3, "C")];
    vi.mocked(ingestBase).mockRejectedValue(new Error("Network Error"));
    const { usuario, cache } = await abrir();
    await atualizar(cache);
    expect(enviadas()).toEqual([1]);
    expect(screen.getByRole("button", { name: "Ligar" })).toBeInTheDocument();
    expect(vi.mocked(toast.error).mock.calls).toEqual([[
        'A opção "Ler arquivos assim que chegam" foi desligada depois de uma falha. Para ligar de novo, vá em Preferências.',
    ]]);

    vi.mocked(ingestBase).mockImplementation(async (id) => {
        mudar(id, { ingest_status: "PENDING", ingest_in_progress: true });
        return resposta({});
    });
    await usuario.click(screen.getByRole("button", { name: "Ligar" }));
    await waitFor(() => expect(enviadas()).toEqual([1, 1, 2, 3]));
});

it("desligada no meio do envio, para nas que já foram", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B")];
    let responder = () => {};
    vi.mocked(ingestBase).mockReturnValueOnce(new Promise((ok) => (responder = () => ok(resposta({})))));
    const { usuario } = await abrir();
    await usuario.click(screen.getByRole("button", { name: "Desligar" }));
    responder();
    await passar(0);
    expect(enviadas()).toEqual([1]);
});

it("em StrictMode, o pedido é um só", async () => {
    servidor.bases = [chegou(1, "A")];
    await abrir("/regras", true);
    expect(enviadas()).toEqual([1]);
});

// ---------------------------------------------------------------- acompanhar

it("só pergunta de tempos em tempos enquanto algo é lido", async () => {
    servidor.bases = [lida(1, "A")];
    const { cache } = await abrir();
    const consultas = () => vi.mocked(fetchBases).mock.calls.length;
    expect(consultas()).toBe(1);
    await passar(30_000);
    expect(consultas()).toBe(1);

    servidor.bases = [chegou(2, "B"), ...servidor.bases];
    await atualizar(cache);
    const antes = consultas();
    await passar(6_500);
    expect(consultas()).toBeGreaterThanOrEqual(antes + 3);

    terminar(2);
    await proximaConsulta();
    await passar(0);
    const depois = consultas();
    await passar(30_000);
    expect(consultas()).toBe(depois);
});

it("também pergunta enquanto uma conciliação ou atribuição pode mudar uma base, e para quando ela termina", async () => {
    servidor.bases = [{ ...lida(1, "A"), pode_mudar: true, versao: 1 }, { ...lida(2, "B"), versao: 1 }];
    const { cache } = await abrir();
    for (const id of [1, 2]) cache.setQueryData(["bases", id, "columns"], []);
    const velha = (id: number) => cache.getQueryState(["bases", id, "columns"])?.isInvalidated;
    const consultas = () => vi.mocked(fetchBases).mock.calls.length;
    await passar(6_500);
    expect(consultas()).toBeGreaterThanOrEqual(4);
    expect([velha(1), velha(2)]).toEqual([false, false]);

    // As colunas que a conciliação criou não estão nas que as telas guardaram.
    mudar(1, { pode_mudar: false, versao: 2 });
    await proximaConsulta();
    expect([velha(1), velha(2)]).toEqual([true, false]);
    const depois = consultas();
    await passar(30_000);
    expect(consultas()).toBe(depois);
});

it("quando a leitura termina, o mês que falta conciliar ganha o número de linhas", async () => {
    servidor.bases = [chegou(1, "Razão 223")];
    vi.mocked(fetchConciliacoes).mockResolvedValue(resposta({ data: [], page: 1, pageSize: 20, total: 0, totalPages: 0 }));
    vi.mocked(fetchPendencias).mockImplementation(async () =>
        resposta({ data: [{ periodo: "2025-12", a: [{ id: 1, nome: "Razão 223", linhas: servidor.bases[0].rowCount ?? null }], b: [] }] }),
    );
    await abrir("/");
    expect(await screen.findByText("Falta a base fiscal de 12/2025")).toBeInTheDocument();
    expect(screen.queryByText(/283 linhas/)).not.toBeInTheDocument();
    terminar(1);
    await proximaConsulta();
    expect(await screen.findByText("12/2025, 283 linhas")).toBeInTheDocument();
});

// ---------------------------------------------------------------- avisar

const avisos = () => vi.mocked(toast.success).mock.calls.map(([texto]) => texto);

it.each(["/regras", "/bases/new", "/bases/7"])("em %s, um aviso rápido diz o arquivo que foi lido", async (rota) => {
    servidor.bases = [chegou(1, "Razão 223 Fornecedores")];
    await abrir(rota);
    terminar(1);
    await proximaConsulta();
    expect(avisos()).toEqual(["Arquivo lido: Razão 223 Fornecedores, 12/2025"]);
    await passar(10_000);
    expect(avisos()).toHaveLength(1);
});

it("arquivos lidos juntos dão um aviso só, quando o último termina", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B"), chegou(3, "C")];
    await abrir();
    terminar(1);
    await proximaConsulta();
    terminar(2);
    await proximaConsulta();
    expect(avisos()).toEqual([]);
    terminar(3);
    await proximaConsulta();
    expect(avisos()).toEqual(["3 arquivos lidos"]);
});

it("cada falha tem o seu aviso, com o nome e o motivo", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B", { periodo: null, periodoChave: null }), chegou(3, "C")];
    await abrir();
    falhar(1, "A planilha termina antes da linha 9.");
    falhar(2);
    terminar(3);
    await proximaConsulta();
    expect(vi.mocked(toast.error).mock.calls.map(([texto, opcoes]) => [texto, opcoes?.description])).toEqual([
        ["Não foi possível ler A, 12/2025", "A planilha termina antes da linha 9."],
        ["Não foi possível ler B", undefined],
    ]);
    expect(avisos()).toEqual(["Arquivo lido: C, 12/2025"]);
});

it("na tela de uma base, o que houve com ela está na tela: só as outras viram aviso rápido", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B"), chegou(3, "C")];
    await abrir("/bases/1");
    falhar(1, "planilha vazia");
    falhar(2, "arquivo corrompido");
    terminar(3);
    await proximaConsulta();
    expect(vi.mocked(toast.error).mock.calls.map(([frase]) => frase)).toEqual(["Não foi possível ler B, 12/2025"]);
    expect(vi.mocked(toast.success).mock.calls).toEqual([["Arquivo lido: C, 12/2025"]]);
});

it("o que já tinha sido lido, ou falhado, quando o app abriu não avisa nada", async () => {
    servidor.bases = [lida(1, "A"), chegou(2, "B", { ingest_status: "FAILED", ingest_job: { id: 9, base_id: 2, status: "FAILED", erro: "x" } })];
    const { cache } = await abrir();
    await atualizar(cache);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
});

it("a que estava sendo lida quando o app abriu avisa ao terminar", async () => {
    servidor.bases = [chegou(1, "A", { ingest_status: "RUNNING", ingest_in_progress: true, ingest_job: { id: 5, base_id: 1, status: "RUNNING" } })];
    await abrir();
    expect(ingestBase).not.toHaveBeenCalled();
    terminar(1);
    await proximaConsulta();
    expect(avisos()).toEqual(["Arquivo lido: A, 12/2025"]);
});

it("leitura tão rápida que nenhuma consulta a viu começar também avisa", async () => {
    servidor.bases = [lida(1, "A", 5)];
    const { cache } = await abrir();
    servidor.bases = [lida(1, "A", 6)];
    await atualizar(cache);
    expect(avisos()).toEqual(["Arquivo lido: A, 12/2025"]);
});

it("em Bases, a linha já mostra: quem ouve a tela é avisado, sem aviso rápido", async () => {
    servidor.bases = [chegou(1, "A"), chegou(2, "B"), chegou(3, "C")];
    const { usuario } = await abrir("/bases");
    const regiao = () => screen.getByRole("status");
    expect(regiao()).toHaveTextContent(/^$/);
    // Um diálogo aberto esconde o resto da página, menos o que tem `aria-live`.
    expect(regiao()).toHaveAttribute("aria-live", "polite");
    falhar(2, "O app foi fechado. Rode novamente.");
    falhar(3, "planilha vazia");
    await proximaConsulta();
    expect(regiao()).toHaveTextContent(
        /^Não foi possível ler B, 12\/2025: O app foi fechado\. Rode novamente\. Não foi possível ler C, 12\/2025: planilha vazia\.$/,
    );
    terminar(1);
    await proximaConsulta();
    expect(regiao()).toHaveTextContent(/^Arquivo lido: A, 12\/2025\.$/);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    // Ao sair e voltar, o que já foi dito não é dito de novo.
    await usuario.click(screen.getByRole("link", { name: "Ir para outra tela" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("link", { name: "Ir para a lista" }));
    expect(regiao()).toHaveTextContent(/^$/);
});
