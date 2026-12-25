import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { Rotas } from "@/App";
import { novoQueryClient } from "@/lib/queryClient";
import { activateLicense, fetchLicenseStatus } from "@/services/licenseService";

vi.mock("@/services/licenseService");
vi.mock("@/services/api", () => {
    const vazio = (url: string) => (url.startsWith("/configs/") ? [] : { data: [], total: 0, totalPages: 0 });
    return { API_BASE_URL: "/api", default: { get: async (url: string) => ({ data: vazio(url) }) } };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const resposta = (data: unknown) => ({ data }) as never;
const recusa = (status: number, data?: unknown) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } });
const semResposta = () => new Error("Network Error");
/** Uma resposta que só chega quando o teste manda. */
function pendente() {
    let chegar!: (data: unknown) => void;
    const promessa = new Promise<never>((resolver) => (chegar = (data) => resolver(resposta(data))));
    return { promessa, chegar: (data: unknown) => act(async () => chegar(data)) };
}

const ATIVA = { status: "active", expiresAt: "2027-12-01T12:00:00.000Z" };
const VENCIDA = { status: "expired", expiresAt: "2026-12-20T12:00:00.000Z" };
const daLicenca = (dados: unknown) => vi.mocked(fetchLicenseStatus).mockResolvedValue(resposta(dados));

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    daLicenca({ status: "not_activated" });
    vi.mocked(activateLicense).mockResolvedValue(resposta({ success: true }));
});

const Endereco = () => <span data-testid="endereco">{useLocation().pathname}</span>;
const endereco = () => screen.getByTestId("endereco").textContent;

function abrir(rota: string) {
    render(
        <StrictMode>
            <QueryClientProvider client={novoQueryClient()}>
                <MemoryRouter initialEntries={[rota]}>
                    <Rotas />
                    <Endereco />
                </MemoryRouter>
            </QueryClientProvider>
        </StrictMode>,
    );
}

const titulo = (name: string) => screen.findByRole("heading", { level: 1, name });
const campo = () => screen.getByRole("textbox", { name: "Chave de licença" });
const ativar = () => screen.getByRole("button", { name: /^Ativa/ });
const noApp = () => titulo("Comece pelas duas bases");
const SEM_VALER = "Sua licença expirou ou foi revogada";

async function abrirAtivar() {
    abrir("/");
    await titulo("Ative sua licença");
}

async function abrirBloqueada(dados: unknown = VENCIDA) {
    daLicenca(dados);
    abrir("/");
    return screen.findByRole("button", { name: "Verificar de novo" });
}

it("sem licença, o app abre em Ativar, com o foco no campo", async () => {
    await abrirAtivar();
    expect(endereco()).toBe("/license/activate");
    expect(campo()).toHaveFocus();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
});

it("chave vazia, ou só de espaços, não é enviada: o campo diz o que falta", async () => {
    await abrirAtivar();
    for (const texto of ["", "   "]) {
        fireEvent.change(campo(), { target: { value: texto } });
        await userEvent.click(ativar());
        expect(campo()).toHaveFocus();
        expect(campo()).toBeInvalid();
        expect(campo()).toHaveAccessibleDescription("Digite a chave de licença.");
    }
    expect(activateLicense).not.toHaveBeenCalled();
});

it("Enter envia a chave sem os espaços das pontas, e o app abre", async () => {
    await abrirAtivar();
    await userEvent.click(campo());
    await userEvent.paste("  AAAA-BBBB-CCCC-DDDD\u00a0 ");
    daLicenca(ATIVA);
    await userEvent.keyboard("{Enter}");
    await noApp();
    expect(endereco()).toBe("/");
    expect(vi.mocked(activateLicense).mock.calls).toEqual([["AAAA-BBBB-CCCC-DDDD"]]);
    expect(vi.mocked(toast.success).mock.calls).toEqual([["Licença ativada"]]);
});

it("dois cliques enviam uma vez, e o que se digita durante o envio não muda a chave", async () => {
    await abrirAtivar();
    const espera = pendente();
    vi.mocked(activateLicense).mockReturnValue(espera.promessa);
    fireEvent.change(campo(), { target: { value: "AAAA" } });
    fireEvent.click(ativar());
    fireEvent.click(ativar());
    fireEvent.submit(campo().closest("form")!);
    fireEvent.change(campo(), { target: { value: "AAAAB" } });
    expect(campo()).toHaveValue("AAAA");
    expect(ativar()).toHaveTextContent("Ativando");
    expect(ativar()).toHaveAttribute("aria-disabled", "true");
    expect(activateLicense).toHaveBeenCalledTimes(1);
    daLicenca(ATIVA);
    await espera.chegar({ success: true });
    await noApp();
    expect(activateLicense).toHaveBeenCalledTimes(1);
});

const RECUSOU =
    "O servidor de licenças recusou a ativação. Confira se a chave está igual à do e-mail da compra. Se estiver, ela pode já estar em uso em outro computador, ter vencido ou ter sido revogada: fale com o suporte.";
const SEM_INTERNET = "Não foi possível falar com o servidor de licenças. Veja se este computador está com internet e tente de novo.";
const FORA_DO_AR = "O servidor de licenças não está conseguindo atender. Espere alguns minutos e tente de novo.";
const NAO_CONFIRMOU = "O servidor de licenças respondeu, mas não confirmou a ativação. Tente de novo. Se continuar assim, fale com o suporte.";
const SEM_SERVIDOR = "Esta instalação do app não está preparada para ativar licenças. Fale com o suporte.";
const NAO_CONCLUIU = "O app não conseguiu concluir a ativação. Tente de novo. Se continuar assim, fale com o suporte.";

it.each([
    ["chave que o servidor não conhece", recusa(400, { error: "HTTP Error 404: Not Found" }), RECUSOU],
    ["chave em uso", recusa(400, { error: "HTTP Error 409: Conflict" }), RECUSOU],
    ["sem internet", recusa(400, { error: "<urlopen error [Errno -3] Temporary failure in name resolution>" }), SEM_INTERNET],
    ["sem internet, no Windows", recusa(400, { error: "<urlopen error [Errno 11001] getaddrinfo failed>" }), SEM_INTERNET],
    ["conexão que cai", recusa(400, { error: "[Errno 104] Connection reset by peer" }), SEM_INTERNET],
    ["conexão fechada", recusa(400, { error: "Remote end closed connection without response" }), SEM_INTERNET],
    ["demora demais", recusa(400, { error: "The read operation timed out" }), SEM_INTERNET],
    ["erro no servidor", recusa(400, { error: "HTTP Error 500: Internal Server Error" }), FORA_DO_AR],
    ["pedidos demais", recusa(400, { error: "HTTP Error 429: Too Many Requests" }), FORA_DO_AR],
    ["resposta sem confirmação", recusa(400, { error: "activation_response_missing_token" }), NAO_CONFIRMOU],
    ["instalação sem o endereço do servidor", recusa(500, { error: "LICENSE_API_BASE_URL not configured" }), SEM_SERVIDOR],
    ["chave que não chegou", recusa(400, { error: "missing_license_key" }), "Digite a chave de licença."],
    ["erro que o app não conhece", recusa(400, { error: "database is locked" }), NAO_CONCLUIU],
    ["resposta sem corpo", recusa(500), NAO_CONCLUIU],
    ["app fechado", semResposta(), "O app não respondeu. Veja se ele ainda está aberto e tente de novo."],
])("%s: a frase aparece sob o campo, e o foco volta a ele", async (_, erro, frase) => {
    await abrirAtivar();
    vi.mocked(activateLicense).mockRejectedValue(erro);
    fireEvent.change(campo(), { target: { value: "AAAA" } });
    ativar().focus();
    fireEvent.click(ativar());
    await waitFor(() => expect(campo()).toHaveAccessibleDescription(frase));
    expect(campo()).toHaveFocus();
    expect(campo()).toBeInvalid();
    expect(campo()).toHaveValue("AAAA");
    expect(screen.getByRole("status")).toHaveTextContent(frase);
    expect(toast.error).not.toHaveBeenCalled();
    fireEvent.change(campo(), { target: { value: "AAAAB" } });
    expect(campo()).toBeValid();
    expect(screen.queryByText(frase)).not.toBeInTheDocument();
});

it("chave aceita de uma licença que já venceu: diz isso, e não abre o app", async () => {
    await abrirAtivar();
    daLicenca(VENCIDA);
    fireEvent.change(campo(), { target: { value: "AAAA" } });
    fireEvent.click(ativar());
    await waitFor(() =>
        expect(campo()).toHaveAccessibleDescription("O servidor aceitou a chave, mas a licença consta como vencida. Fale com o suporte."),
    );
    expect(endereco()).toBe("/license/activate");
    expect(toast.success).not.toHaveBeenCalled();
});

it("ativou, mas a situação não pôde ser lida: o app abre, como sempre que ela não se sabe", async () => {
    await abrirAtivar();
    vi.mocked(fetchLicenseStatus).mockRejectedValue(recusa(500, { error: "internal_error" }));
    fireEvent.change(campo(), { target: { value: "AAAA" } });
    fireEvent.click(ativar());
    await noApp();
    expect(toast.success).toHaveBeenCalledWith("Licença ativada");
});

it("vencida: diz até quando valeu, o que fazer, e que nada foi apagado", async () => {
    await abrirBloqueada();
    expect(endereco()).toBe("/license/blocked");
    await titulo(SEM_VALER);
    expect(screen.getByText(/Ela valeu até 20\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByText(/continuam guardadas neste computador/)).toBeInTheDocument();
});

it("revogada não fala em data", async () => {
    await abrirBloqueada({ status: "blocked", expiresAt: "2027-12-01T12:00:00.000Z" });
    await titulo(SEM_VALER);
    expect(screen.queryByText(/valeu até/)).not.toBeInTheDocument();
});

it("tempo demais sem confirmar pela internet não é licença vencida nem revogada", async () => {
    await abrirBloqueada({ status: "blocked_offline", expiresAt: "2027-12-01T12:00:00.000Z" });
    await titulo("Sua licença precisa ser confirmada");
    expect(screen.queryByText(/revogada|venceu|valeu/)).not.toBeInTheDocument();
});

it("Verificar de novo mostra que verifica e diz que continua bloqueada, a cada vez", async () => {
    const botao = await abrirBloqueada();
    for (let vez = 1; vez <= 2; vez++) {
        const antes = vi.mocked(fetchLicenseStatus).mock.calls.length;
        const espera = pendente();
        vi.mocked(fetchLicenseStatus).mockReturnValue(espera.promessa);
        botao.focus();
        fireEvent.click(botao);
        fireEvent.click(botao);
        expect(botao).toHaveTextContent("Verificando");
        expect(botao).toHaveFocus();
        expect(screen.getByRole("status")).toBeEmptyDOMElement();
        await espera.chegar(VENCIDA);
        await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("A licença continua bloqueada."));
        expect(botao).toHaveTextContent("Verificar de novo");
        expect(fetchLicenseStatus).toHaveBeenCalledTimes(antes + 1);
    }
});

it("Verificar de novo com a licença renovada abre o app", async () => {
    const botao = await abrirBloqueada();
    daLicenca(ATIVA);
    fireEvent.click(botao);
    await noApp();
    expect(endereco()).toBe("/");
});

it.each([
    [recusa(500, { error: "internal_error" }), "Não foi possível verificar. O app encontrou um erro que não soube explicar. Tente de novo."],
    [semResposta(), "Não foi possível verificar. O app não respondeu. Veja se ele ainda está aberto e tente de novo."],
])("Verificar de novo que falha diz por quê, sem código, e continua bloqueada (%#)", async (erro, frase) => {
    const botao = await abrirBloqueada();
    vi.mocked(fetchLicenseStatus).mockRejectedValue(erro);
    fireEvent.click(botao);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(frase));
    await titulo(SEM_VALER);
});

it("bloqueada, dá para digitar a chave da licença renovada e voltar", async () => {
    await abrirBloqueada();
    await userEvent.click(screen.getByRole("link", { name: "Digitar a chave" }));
    await titulo("Ative sua licença");
    expect(campo()).toHaveFocus();
    await userEvent.click(screen.getByRole("link", { name: "Voltar" }));
    await titulo(SEM_VALER);
});

it.each(["/license/activate", "/license/blocked", "/license", "/license/qualquer"])(
    "com licença, %s nunca mostra a tela de licença: vai para o app",
    async (rota) => {
        const espera = pendente();
        vi.mocked(fetchLicenseStatus).mockReturnValue(espera.promessa);
        const vistos: string[] = [];
        const observador = new MutationObserver(() => vistos.push(document.body.textContent ?? ""));
        observador.observe(document.body, { childList: true, subtree: true, characterData: true });
        abrir(rota);
        await act(async () => {});
        await espera.chegar(ATIVA);
        await noApp();
        observador.disconnect();
        expect(vistos.join()).not.toMatch(/Ative sua licença|Sua licença/);
        expect(endereco()).toBe("/");
    },
);

it("sem licença, a tela de bloqueada leva a Ativar", async () => {
    abrir("/license/blocked");
    await titulo("Ative sua licença");
    expect(endereco()).toBe("/license/activate");
});

it("endereço desconhecido mostra a barra do app e o caminho para Conciliações", async () => {
    daLicenca(ATIVA);
    abrir("/nao/existe/mesmo");
    await titulo("Esta página não existe");
    expect(screen.getByRole("navigation", { name: "Principal" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveFocus();
    await userEvent.click(screen.getByRole("link", { name: "Ir para Conciliações" }));
    await noApp();
});
