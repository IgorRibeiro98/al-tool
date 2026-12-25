import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/components/Layout";
import type { Situacao } from "@/lib/situacao";
import { fetchBases } from "@/services/baseService";
import { getConciliacao } from "@/services/conciliacaoService";
import { fetchLicenseStatus } from "@/services/licenseService";
import { fetchNota, fetchNotas, type Coluna, type FiltroNotas, type Nota, type PaginaDeNotas } from "@/services/notasService";
import Resultado from "./Resultado";

vi.mock("@/services/baseService");
vi.mock("@/services/conciliacaoService");
vi.mock("@/services/licenseService");
vi.mock("@/services/maintenanceService");
vi.mock("@/services/notasService");

const coluna = (nome: string, titulo: string, padrao = false, monetaria = false): Coluna => ({ nome, titulo, monetaria, padrao });
const COLUNAS = {
    a: [
        coluna("nota", "Nota", true),
        coluna("fornecedor", "Fornecedor"),
        coluna("data", "Data"),
        coluna("doc", "Documento"),
        coluna("valor", "Valor", false, true),
    ],
    b: [coluna("nf", "NF", true), coluna("cfop", "CFOP")],
};

type Parcial = Omit<Partial<Nota>, "situacao"> & { situacao?: Situacao | null };

/** Uma nota nos dois lados, com 100,00 em cada um. Um lado sem linhas fica nulo, como na API. */
function nota(n: number, campos: Parcial = {}): Nota {
    const { linhasA = 1, linhasB = 1, situacao = "conc" } = campos;
    const comparada = situacao === "dif" || situacao === "conc";
    return {
        id: linhasA > 0 ? `A${n}` : `B${n}`,
        situacao,
        grupo: { dif: "Encontrado com diferença, BASE A MAIOR", nao: "Não encontrado", nav: "NF Cancelada", conc: "Conciliado" }[situacao!] ?? null,
        chave: comparada ? "CHAVE_1" : null,
        chaveValor: comparada ? String(n) : null,
        valorA: linhasA > 0 ? 100 : null,
        valorB: linhasB > 0 ? 100 : null,
        diferenca: comparada ? 0 : null,
        linhasA,
        linhasB,
        a: linhasA > 0 ? { nota: `N${n}`, fornecedor: "Papelaria Central", data: "10/10/2025", doc: `D${n}`, valor: 100 } : null,
        b: linhasB > 0 ? { nf: `F${n}`, cfop: "1101" } : null,
        ...campos,
    };
}
const varias = (quantas: number, desde: number, campos: Parcial) =>
    Array.from({ length: quantas }, (_, i) => nota(desde + i, campos));

const conciliacao = (campos: Partial<JobConciliacao> = {}): JobConciliacao => ({
    id: 3,
    nome: "Fornecedores 10/2025",
    status: "DONE",
    etapas: ["estorno", "cancelamento", "conciliacao"],
    config_conciliacao_id: 7,
    created_at: "2026-12-23 12:00:00",
    updated_at: "2026-12-23 12:00:00",
    bases: { a: [{ id: 1, nome: "Razão 223", periodo: "10/2025" }], b: [{ id: 2, nome: "Livro de Entradas", periodo: "10/2025" }] },
    ...campos,
});

/** O que o backend de mentira tem agora. */
let servidor: { job: JobConciliacao; notas: Nota[]; colunas: PaginaDeNotas["colunas"]; sinalInvertido: boolean };

const PAGINA = 50;
const soma = (notas: Nota[], campo: "valorA" | "valorB" | "diferenca") => notas.reduce((s, n) => s + (n[campo] ?? 0), 0);
const so = (valores: Record<string, unknown> | null, colunas: string[] = []) =>
    valores && Object.fromEntries(colunas.map((c) => [c, valores[c]]));

/** Responde como `GET /notas`: `resumo` respeita a busca e ignora o filtro; `somas` e `total` respeitam os dois. */
function responder(f: FiltroNotas): PaginaDeNotas {
    for (const [pedidas, existem] of [[f.colunasA, servidor.colunas.a], [f.colunasB, servidor.colunas.b]] as const) {
        const falta = pedidas?.find((p) => !existem.some((c) => c.nome === p));
        if (falta) throw { response: { status: 400, data: { error: `A coluna "${falta}" não existe nesta conciliação.` } } };
    }
    const comparou = servidor.job.etapas.includes("conciliacao");
    const achadas = servidor.notas.filter((n) => !f.search || JSON.stringify([n.a, n.b]).includes(f.search));
    const situacao = { dif: 0, nao: 0, nav: 0, conc: 0 };
    const grupo: PaginaDeNotas["resumo"]["grupo"] = { a: {}, b: {} };
    for (const n of achadas) {
        if (n.situacao) situacao[n.situacao] += 1;
        const doLado = grupo[n.linhasA > 0 ? "a" : "b"];
        if (!comparou) doLado[n.grupo ?? ""] = (doLado[n.grupo ?? ""] ?? 0) + 1;
    }
    const filtradas = achadas.filter(
        (n) =>
            (!f.situacao || n.situacao === f.situacao) &&
            (f.grupo === undefined || (n.grupo ?? "") === f.grupo) &&
            (!f.lado || (f.lado === "a" ? n.linhasA : n.linhasB) > 0),
    );
    if (f.ordem === "diferenca") filtradas.sort((x, y) => Math.abs(y.diferenca ?? 0) - Math.abs(x.diferenca ?? 0));
    return {
        page: f.page,
        pageSize: PAGINA,
        total: filtradas.length,
        totalPages: Math.ceil(filtradas.length / PAGINA),
        resumo: { situacao, grupo },
        somas: { a: soma(filtradas, "valorA"), b: soma(filtradas, "valorB"), diferenca: soma(filtradas, "diferenca") },
        colunas: servidor.colunas,
        searchColumns: [
            ...(comparou ? [{ id: "__chaves__", label: "Todas as chaves" }] : []),
            { id: "col:Fornecedor", label: "Fornecedor" },
        ],
        sinalInvertido: servidor.sinalInvertido,
        data: filtradas
            .slice((f.page - 1) * PAGINA, f.page * PAGINA)
            .map((n) => ({ ...n, a: so(n.a, f.colunasA), b: so(n.b, f.colunasB) })),
    };
}

beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    servidor = { job: conciliacao(), notas: [nota(1)], colunas: COLUNAS, sinalInvertido: false };
    vi.mocked(fetchLicenseStatus).mockResolvedValue({ data: { status: "active", expiresAt: null } } as never);
    vi.mocked(fetchBases).mockResolvedValue({ data: { data: [], total: 0 } } as never);
    vi.mocked(getConciliacao).mockImplementation(async () => ({ data: { job: servidor.job, metrics: null } }) as never);
    vi.mocked(fetchNotas).mockImplementation(async (_, f) => responder(f));
    vi.mocked(fetchNota).mockReturnValue(new Promise(() => {})); // o painel da nota tem os testes dele
});
afterEach(() => {
    vi.useRealTimers();
    window.innerWidth = 1024;
});

/** As próximas respostas de `/notas` só chegam depois de chamar o que isto devolve. */
function segurar() {
    let soltar: () => void;
    const espera = new Promise<void>((ok) => (soltar = ok));
    vi.mocked(fetchNotas).mockImplementation(async (_, f) => {
        await espera;
        return responder(f);
    });
    return () => act(async () => soltar());
}

let endereco = "";
let voltar: () => void;
let avancar: () => void;
function Endereco() {
    const { pathname, search } = useLocation();
    const navegar = useNavigate();
    endereco = pathname + search;
    voltar = () => navegar(-1);
    avancar = () => navegar(1);
    return null;
}

function abrir(rota = "/conciliacoes/3") {
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })}>
            <MemoryRouter initialEntries={[rota]}>
                <Endereco />
                <Routes>
                    <Route element={<Layout />}>
                        <Route index element={<Link to="/conciliacoes/3">Abrir</Link>} />
                        <Route path="conciliacoes/:id" element={<Resultado />} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return userEvent.setup();
}

const tabela = () => screen.findByRole("grid", { name: "Notas" });
/** As linhas de notas: só elas têm seleção. */
const linhas = () => within(screen.getByRole("grid")).getAllByRole("row").filter((l) => l.hasAttribute("aria-selected"));
const selecionada = () => linhas().findIndex((l) => l.getAttribute("aria-selected") === "true");
const filtro = (nome: RegExp | string) => screen.getByRole("button", { name: nome });
const busca = () => screen.getByRole("searchbox", { name: "Buscar nota" });
const ultimoPedido = () => vi.mocked(fetchNotas).mock.lastCall![1];
const rodape = () => within(screen.getByRole("grid")).getAllByRole("row").at(-1)!;
/** O que está marcado como do pedido anterior. */
const antigos = () => [...document.querySelectorAll("[data-antigo]")];

// ---------------------------------------------------------------- abrir

it("abre no primeiro filtro que tem notas", async () => {
    servidor.notas = [nota(1, { situacao: "nao", linhasB: 0 }), nota(2, { situacao: "nao", linhasA: 0 }), nota(3)];
    abrir();
    await tabela();
    expect(filtro("Com diferença 0")).toHaveAttribute("aria-pressed", "false");
    expect(filtro("Não encontrado 2")).toHaveAttribute("aria-pressed", "true");
    expect(linhas()).toHaveLength(2);
    expect(within(screen.getByRole("group", { name: "Situação" })).getAllByRole("button").map((b) => b.textContent)).toEqual([
        "Com diferença 0",
        "Não encontrado 2",
        "Não avaliado 0",
        "Conciliado 1",
        "Todas 3",
    ]);
});

it("pergunta primeiro o que existe, depois pede com filtro e colunas, e só então mostra a tabela", async () => {
    servidor.notas = [nota(1, { situacao: "dif", diferenca: 5 })];
    let soltar!: () => void;
    const espera = new Promise<void>((ok) => (soltar = ok));
    vi.mocked(fetchNotas).mockImplementation(async (_, f) => {
        if (f.situacao) await espera;
        return responder(f);
    });
    abrir();
    await waitFor(() => expect(fetchNotas).toHaveBeenCalledTimes(2));
    expect(vi.mocked(fetchNotas).mock.calls).toEqual([
        [3, { page: 1 }],
        [3, { page: 1, situacao: "dif", colunasA: ["nota"], colunasB: ["nf"] }],
    ]);
    expect(screen.getByRole("status", { name: "Carregando página" })).toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Situação" })).not.toBeInTheDocument();
    await act(async () => soltar());
    await tabela();
    expect(screen.getByRole("gridcell", { name: "N1" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Carregando página" })).not.toBeInTheDocument();
});

it("filtro, busca, ordem e página vêm do endereço", async () => {
    servidor.notas = varias(120, 1, { situacao: "dif", diferenca: 5 });
    abrir("/conciliacoes/3?s=dif&q=Papelaria&c=col:Fornecedor&o=diferenca&p=2");
    await tabela();
    expect(ultimoPedido()).toEqual({
        page: 2,
        situacao: "dif",
        search: "Papelaria",
        searchColumn: "col:Fornecedor",
        ordem: "diferenca",
        colunasA: ["nota"],
        colunasB: ["nf"],
    });
    expect(busca()).toHaveValue("Papelaria");
    expect(rodape()).toHaveTextContent("51 a 100 de 120");
});

it("endereço com valores que não existem abre como se não os tivesse", async () => {
    servidor.notas = [nota(1, { situacao: "nav", linhasA: 0 })];
    abrir("/conciliacoes/3?s=xyz&q=F1&c=col:Outra&o=foo&p=-4");
    await tabela();
    expect(ultimoPedido()).toMatchObject({ page: 1, situacao: "nav", searchColumn: "__chaves__" });
    expect(ultimoPedido().ordem).toBeUndefined();
});

it("página que não existe mais leva à última", async () => {
    servidor.notas = varias(120, 1, {});
    vi.mocked(fetchNotas).mockImplementation(async (_, f) => {
        await new Promise((ok) => setTimeout(ok, 30));
        return responder(f);
    });
    abrir("/conciliacoes/3?s=conc&p=9");
    const vistos = new Set<string>();
    const observador = new MutationObserver(() => {
        const texto = document.body.textContent!;
        for (const falso of ["Nenhuma nota", "401 a 120"]) if (texto.includes(falso)) vistos.add(falso);
    });
    observador.observe(document.body, { childList: true, subtree: true, characterData: true });
    await waitFor(() => expect(endereco).toBe("/conciliacoes/3?s=conc&p=3"));
    await waitFor(() => expect(linhas()).toHaveLength(20));
    observador.disconnect();
    expect([...vistos]).toEqual([]);
});

// ---------------------------------------------------------------- linhas

it("nota com várias linhas mostra a primeira e quantas mais", async () => {
    servidor.notas = [nota(1, { situacao: "dif", linhasB: 2, diferenca: 5 })];
    abrir();
    await tabela();
    const [linha] = linhas();
    expect(within(linha).getByText("F1")).toBeInTheDocument();
    expect(within(linha).getByText("+1")).toBeInTheDocument();
});

it("o lado que não existe diz onde a nota está; valor ilegível não é lado que falta", async () => {
    servidor.notas = [
        nota(1, { situacao: "nao", linhasA: 0 }),
        nota(2, { situacao: "nao", linhasB: 0 }),
        nota(3, { situacao: "nav", grupo: "Valor ilegível", linhasB: 0, valorA: null }),
        nota(4, { situacao: "conc", grupo: "Conciliado_Estorno", linhasB: 0 }),
        nota(5, { situacao: "nav", linhasA: 0 }),
    ];
    abrir("/conciliacoes/3?s=todas");
    await tabela();
    const [soFiscal, soContabil, ilegivel, estornada, cancelada] = linhas();
    expect(within(soFiscal).getByText("só existe na fiscal")).toBeInTheDocument();
    expect(within(soContabil).getByText("só existe na contábil")).toBeInTheDocument();
    expect(within(ilegivel).getByText("N3")).toBeInTheDocument();
    // Quem ficou fora da comparação pode existir do outro lado: a tela diz por que ficou, e não que é só dali.
    expect(within(ilegivel).getByText("valor ilegível")).toBeInTheDocument();
    expect(within(estornada).getByText("estornada")).toBeInTheDocument();
    expect(within(cancelada).getByText("cancelada")).toBeInTheDocument();
    expect(screen.getAllByText(/^só existe/)).toHaveLength(2);
});

it("a espinha tem número só onde houve comparação", async () => {
    servidor.notas = [
        nota(1, { situacao: "dif", valorA: 105, diferenca: 5 }),
        nota(2, { situacao: "nao", linhasB: 0 }),
        nota(3, { situacao: "nav", linhasA: 0 }),
        nota(4),
        nota(5, { linhasB: 0, grupo: "Conciliado_Estorno" }),
    ];
    abrir("/conciliacoes/3?s=todas");
    await tabela();
    expect(linhas().map((l) => l.querySelector("[data-espinha]")!.textContent)).toEqual([
        "+5,00",
        "Não encontrado",
        "Não avaliado",
        "0,00",
        "estorno",
    ]);
});

it("os títulos dizem o lado, e o sinal invertido aparece no valor fiscal", async () => {
    servidor.sinalInvertido = true;
    abrir();
    await tabela();
    const titulos = screen.getAllByRole("columnheader").map((c) => c.getAttribute("aria-label")).filter(Boolean);
    expect(titulos).toEqual([
        "Nota, contábil",
        "Valor, contábil",
        "Diferença",
        "Valor (sinal invertido), fiscal",
        "NF, fiscal",
    ]);
    expect(screen.getByText("Valor (sinal invertido)")).toBeInTheDocument();
});

it("o leitor de tela sabe a coluna de cada célula e o lugar da nota na lista", async () => {
    servidor.notas = [...varias(143, 1, { situacao: "dif", valorA: 105, diferenca: 5 })];
    localStorage.setItem("colunas:7", JSON.stringify({ a: ["nota", "data"], b: ["nf"] }));
    abrir("/conciliacoes/3?p=2");
    const grade = await tabela();
    const vaos = (linha: Element) =>
        [...linha.querySelectorAll("[role=columnheader], [role=gridcell]")].map((c) => Number(c.getAttribute("aria-colspan") ?? 1));
    const todas = within(grade).getAllByRole("row");
    expect(vaos(todas[0])).toEqual([3, 1, 2]);
    for (const linha of todas) expect(vaos(linha).reduce((a, b) => a + b)).toBe(6);
    expect(grade).toHaveAttribute("aria-rowcount", "146"); // dois cabeçalhos, 143 notas e o rodapé
    const indices = todas.map((l) => Number(l.getAttribute("aria-rowindex")));
    expect(indices.slice(0, 3)).toEqual([1, 2, 53]);
    expect(indices.at(-2)).toBe(102);
    expect(indices.at(-1)).toBe(146);
});

it("sem nenhuma coluna marcada, toda linha continua com as mesmas colunas", async () => {
    servidor.notas = [nota(1, { situacao: "nao", linhasB: 0 }), nota(2, { situacao: "nao", linhasA: 0 })];
    localStorage.setItem("colunas:7", JSON.stringify({ a: [], b: [] }));
    abrir();
    const grade = await tabela();
    for (const linha of within(grade).getAllByRole("row")) {
        const celulas = [...linha.querySelectorAll("[role=columnheader], [role=gridcell]")];
        expect(celulas.reduce((n, c) => n + Number(c.getAttribute("aria-colspan") ?? 1), 0)).toBe(5);
    }
});

it("o rodapé soma todas as notas do filtro, e a diferença só em Com diferença", async () => {
    servidor.notas = [...varias(143, 1, { situacao: "dif", valorA: 105, diferenca: 5 }), nota(200)];
    const usuario = abrir();
    await tabela();
    expect(rodape()).toHaveTextContent("1 a 50 de 143");
    expect(rodape()).toHaveTextContent("soma das 143 notas");
    expect(rodape()).toHaveTextContent("15.015,00");
    expect(rodape()).toHaveTextContent("+715,00");
    await usuario.click(filtro("Conciliado 1"));
    await waitFor(() => expect(rodape()).toHaveTextContent("soma de 1 nota"));
    expect(rodape().querySelector("[data-espinha]")!.textContent).toBe("");
});

it("as páginas andam sem perder o foco, e param na última", async () => {
    servidor.notas = varias(70, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    await tabela();
    const proxima = screen.getByRole("button", { name: "Próxima página" });
    await usuario.click(proxima);
    await waitFor(() => expect(linhas()).toHaveLength(20));
    expect(endereco).toBe("/conciliacoes/3?p=2");
    expect(screen.getByRole("button", { name: "Próxima página" })).toHaveFocus();
    expect(proxima).toHaveAttribute("aria-disabled", "true");
    await usuario.click(proxima);
    expect(endereco).toBe("/conciliacoes/3?p=2");
});

it("cliques rápidos em Próxima contam na mesma lista, e não na que ainda não chegou", async () => {
    servidor.notas = [...varias(170, 1, {}), nota(300, { situacao: "nav", linhasA: 0 })];
    const usuario = abrir("/conciliacoes/3?s=conc");
    await tabela();
    const anterior = () => screen.getByRole("button", { name: "Página anterior" });
    const proxima = () => screen.getByRole("button", { name: "Próxima página" });
    let soltar = segurar();
    await usuario.click(proxima());
    expect(anterior()).not.toHaveAttribute("aria-disabled");
    expect(proxima()).not.toHaveAttribute("aria-disabled");
    await usuario.click(proxima());
    expect(endereco).toBe("/conciliacoes/3?s=conc&p=3");
    await soltar();
    await waitFor(() => expect(rodape()).toHaveTextContent("101 a 150 de 170"));

    soltar = segurar();
    await usuario.click(filtro("Não avaliado 1"));
    // Os botões dizem que não atendem: a página que abririam seria a de uma lista que ainda não se conhece.
    expect(anterior()).toHaveAttribute("aria-disabled", "true");
    expect(proxima()).toHaveAttribute("aria-disabled", "true");
    await usuario.click(proxima());
    expect(endereco).toBe("/conciliacoes/3?s=nav");
    await soltar();
    await waitFor(() => expect(rodape()).toHaveTextContent("1 a 1 de 1"));
    expect(proxima()).toHaveFocus();
});

it("lista vazia não tem página para onde ir, mesmo com um número alto no endereço", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir("/conciliacoes/3?q=zzz&p=9");
    await tabela();
    for (const nome of ["Página anterior", "Próxima página"]) {
        const botao = screen.getByRole("button", { name: nome });
        expect(botao).toHaveAttribute("aria-disabled", "true");
        await usuario.click(botao);
        expect(endereco).toBe("/conciliacoes/3?q=zzz&p=9");
    }
});

// ---------------------------------------------------------------- enquanto a resposta não chega

it("ao trocar de filtro, linhas e somas ficam marcadas como antigas até as novas chegarem", async () => {
    servidor.notas = [...varias(2, 1, { situacao: "dif", valorA: 105, diferenca: 5 }), nota(9)];
    const usuario = abrir();
    const grade = await tabela();
    expect(antigos()).toEqual([]);
    const soltar = segurar();
    await usuario.click(filtro("Conciliado 1"));
    expect(filtro("Conciliado 1")).toHaveAttribute("aria-pressed", "true"); // o clique responde na hora
    expect(grade).toHaveAttribute("aria-busy", "true");
    expect(antigos().some((e) => e.contains(linhas()[0]))).toBe(true);
    expect(antigos().some((e) => e.contains(rodape()))).toBe(true);
    expect(rodape()).toHaveTextContent("+10,00");
    await soltar();
    await waitFor(() => expect(linhas()).toHaveLength(1));
    expect(antigos()).toEqual([]);
    expect(grade).not.toHaveAttribute("aria-busy");
});

it("a coluna só se diz ordenada quando as linhas já estão na ordem", async () => {
    servidor.notas = [nota(1, { situacao: "dif", diferenca: 5 }), nota(2, { situacao: "dif", diferenca: -90 })];
    const usuario = abrir();
    await tabela();
    const soltar = segurar();
    await usuario.click(screen.getByRole("button", { name: "Diferença" }));
    const cabecalho = screen.getByRole("columnheader", { name: "Diferença" });
    expect(cabecalho).not.toHaveAttribute("aria-sort");
    await soltar();
    await waitFor(() => expect(cabecalho).toHaveAttribute("aria-sort", "descending"));
    expect(linhas()[0]).toHaveTextContent("N2");
});

it("ao trocar de base, o nome dela só muda junto com as linhas", async () => {
    servidor.job = conciliacao({ etapas: ["estorno", "cancelamento"], config_conciliacao_id: null });
    servidor.notas = [isolada(1, "Conciliado_Estorno"), isolada(2, "NF Cancelada", "b")];
    const usuario = abrir();
    await tabela();
    const soltar = segurar();
    await usuario.click(filtro("Fiscal"));
    expect(filtro("Fiscal")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Razão 223, 10/2025")).toBeInTheDocument();
    expect(screen.queryByText("Livro de Entradas, 10/2025")).not.toBeInTheDocument();
    await soltar();
    expect(await screen.findByText("Livro de Entradas, 10/2025")).toBeInTheDocument();
});

it("durante uma busca, as contagens também são da busca anterior e ficam marcadas", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    await tabela();
    const soltar = segurar();
    await usuario.type(busca(), "N1");
    await waitFor(() => expect(antigos().some((e) => filtro("Com diferença 3").contains(e))).toBe(true));
    await soltar();
    await waitFor(() => expect(filtro("Com diferença 1")).toBeInTheDocument());
    expect(antigos()).toEqual([]);
});

it("trocar de filtro volta à página 1, e Voltar desfaz", async () => {
    servidor.notas = [...varias(70, 1, { situacao: "dif", diferenca: 5 }), nota(200)];
    const usuario = abrir("/conciliacoes/3?p=2");
    await tabela();
    await usuario.click(filtro("Conciliado 1"));
    await waitFor(() => expect(linhas()).toHaveLength(1));
    expect(endereco).toBe("/conciliacoes/3?s=conc");
    act(() => voltar());
    await waitFor(() => expect(linhas()).toHaveLength(20));
    expect(filtro("Com diferença 70")).toHaveAttribute("aria-pressed", "true");
});

// ---------------------------------------------------------------- ordem

it("clicar em Diferença põe as maiores primeiro; clicar de novo volta à ordem do arquivo", async () => {
    servidor.notas = [nota(1, { situacao: "dif", diferenca: 5 }), nota(2, { situacao: "dif", diferenca: -90 })];
    const usuario = abrir();
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Diferença" }));
    await waitFor(() => expect(linhas()[0]).toHaveTextContent("N2"));
    expect(ultimoPedido().ordem).toBe("diferenca");
    expect(screen.getByRole("columnheader", { name: "Diferença" })).toHaveAttribute("aria-sort", "descending");
    expect(endereco).toBe("/conciliacoes/3?o=diferenca");
    await usuario.click(screen.getByRole("button", { name: "Diferença" }));
    await waitFor(() => expect(linhas()[0]).toHaveTextContent("N1"));
    expect(endereco).toBe("/conciliacoes/3");
});

it("onde não houve comparação, Diferença não é botão", async () => {
    servidor.notas = [nota(1, { situacao: "nao", linhasB: 0 })];
    abrir();
    await tabela();
    expect(screen.getByRole("columnheader", { name: "Diferença" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Diferença" })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- teclado

it("as setas trocam a nota desde que a página abre, levam o foco à tabela e param nas pontas", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    const grade = await tabela();
    expect(screen.getByRole("main")).toHaveFocus();
    expect(selecionada()).toBe(0);
    await usuario.keyboard("{ArrowUp}");
    expect(selecionada()).toBe(0);
    await usuario.keyboard("{ArrowDown}");
    expect(selecionada()).toBe(1);
    expect(grade).toHaveFocus();
    expect(grade).toHaveAttribute("aria-activedescendant", linhas()[1].id);
    await usuario.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(selecionada()).toBe(2);
    await usuario.keyboard("{Home}");
    expect(selecionada()).toBe(0);
    await usuario.keyboard("{PageDown}");
    expect(selecionada()).toBeGreaterThan(0);
    await usuario.keyboard("{End}");
    expect(selecionada()).toBe(2);
});

it("clicar numa linha a seleciona, e as setas seguem dali; outro filtro volta à primeira", async () => {
    servidor.notas = [...varias(4, 1, { situacao: "dif", diferenca: 5 }), ...varias(3, 20, {})];
    const usuario = abrir();
    await tabela();
    await usuario.click(linhas()[2]);
    expect(selecionada()).toBe(2);
    expect(screen.getByRole("grid")).toHaveFocus();
    await usuario.keyboard("{ArrowUp}");
    expect(selecionada()).toBe(1);
    await usuario.click(filtro("Conciliado 3"));
    await waitFor(() => expect(linhas()).toHaveLength(3));
    expect(selecionada()).toBe(0);
    await usuario.keyboard("{ArrowDown}"); // com o foco no botão do filtro
    expect(selecionada()).toBe(1);

    // Também quando a mesma nota está na lista nova: ela pode ter ido parar longe, e a rolagem volta ao topo.
    await usuario.click(filtro("Todas 7"));
    await waitFor(() => expect(linhas()).toHaveLength(7));
    expect(selecionada()).toBe(0);
});

it("o foco só passa para a tabela ao soltar o mouse, mesmo fora dela: antes disso, cancelaria a seleção de texto", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    const grade = await tabela();
    await usuario.pointer({ keys: "[MouseLeft>]", target: within(linhas()[1]).getByText("N2") });
    expect(grade).not.toHaveFocus();
    await usuario.pointer({ keys: "[/MouseLeft]", target: screen.getByRole("heading", { level: 1 }) });
    expect(grade).toHaveFocus();
    expect(grade).toHaveAttribute("aria-activedescendant", linhas()[0].id);

    // Arrastar o que já está selecionado acaba sem o evento de soltar o botão.
    await usuario.pointer({ keys: "[MouseLeft>]", target: within(linhas()[1]).getByText("N2") });
    expect(grade).not.toHaveFocus();
    fireEvent.dragEnd(within(linhas()[1]).getByText("N2"));
    expect(grade).toHaveFocus();
    await usuario.pointer("[/MouseLeft]");

    // Quem apertou em outro lugar continua com o foco lá.
    await usuario.click(busca());
    expect(busca()).toHaveFocus();
});

it("as teclas da página não valem com um menu aberto", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Colunas" }));
    await usuario.keyboard("{ArrowDown}{ArrowDown}/");
    expect(screen.getByRole("menu")).toContainElement(document.activeElement as HTMLElement);
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(selecionada()).toBe(0);
});

it("/ vai para a busca, mas não dentro de um campo, e a seta para baixo volta à tabela", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    const grade = await tabela();
    await usuario.keyboard("/");
    expect(busca()).toHaveFocus();
    expect(busca()).toHaveValue("");
    await usuario.keyboard("/");
    expect(busca()).toHaveValue("/");
    await usuario.keyboard("{Backspace}{ArrowDown}");
    expect(grade).toHaveFocus();
    expect(selecionada()).toBe(0);
});

// ---------------------------------------------------------------- busca

it("a busca espera 300 ms, vai à página 1, mantém o foco e muda as contagens", async () => {
    servidor.notas = [...varias(70, 1, { situacao: "dif", diferenca: 5 }), nota(200)];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    abrir("/conciliacoes/3?s=dif&p=2");
    await tabela();
    const usuario = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const antes = vi.mocked(fetchNotas).mock.calls.length;
    await usuario.type(busca(), "N7 ");
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(fetchNotas).toHaveBeenCalledTimes(antes);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(fetchNotas).toHaveBeenCalledTimes(antes + 1);
    expect(ultimoPedido()).toMatchObject({ page: 1, search: "N7", searchColumn: "__chaves__" });
    expect(endereco).toBe("/conciliacoes/3?s=dif&q=N7");
    await waitFor(() => expect(filtro("Com diferença 2")).toHaveAttribute("aria-pressed", "true")); // N7 e N70
    expect(filtro("Conciliado 0")).toBeInTheDocument();
    expect(busca()).toHaveFocus();
    expect(busca()).toHaveValue("N7 "); // o espaço de quem ainda vai escrever a próxima palavra não some
    await usuario.keyboard(" ");
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(fetchNotas).toHaveBeenCalledTimes(antes + 1); // nem vira uma busca nova
});

it("a tecla que chega junto com o envio da busca não se perde", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    abrir();
    await tabela();
    fireEvent.change(busca(), { target: { value: "20" } });
    act(() => {
        vi.advanceTimersByTime(300); // envia "20"
        fireEvent.change(busca(), { target: { value: "207" } }); // antes de o endereço novo chegar à tela
    });
    expect(busca()).toHaveValue("207");
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(busca()).toHaveValue("207");
    expect(endereco).toBe("/conciliacoes/3?q=207");
});

it("Voltar e Avançar levam o campo de busca junto", async () => {
    servidor.notas = varias(30, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    await tabela();
    await usuario.type(busca(), "N2");
    await waitFor(() => expect(endereco).toBe("/conciliacoes/3?q=N2"));
    await usuario.click(await screen.findByRole("button", { name: /^Todas/ }));
    await usuario.type(busca(), "0");
    await waitFor(() => expect(endereco).toBe("/conciliacoes/3?q=N20&s=todas"));
    act(() => voltar());
    expect(busca()).toHaveValue("N2");
    act(() => avancar());
    expect(busca()).toHaveValue("N20");
});

it("busca sem resultado diz isso em uma linha e deixa limpar", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir("/conciliacoes/3?q=zzz");
    const grade = await tabela();
    const aviso = "Nenhuma nota com “zzz” em Com diferença.";
    expect(within(grade).getAllByRole("gridcell")[0]).toHaveTextContent(aviso);
    // A região que avisa o leitor de tela já estava na página: é o texto dela que muda.
    expect(rodape().querySelector("[aria-live]")).toHaveTextContent(aviso);
    expect(busca()).toHaveValue("zzz");
    await usuario.click(within(grade).getByRole("button", { name: "Limpar busca" }));
    await waitFor(() => expect(linhas()).toHaveLength(3));
    expect(busca()).toHaveValue("");
    expect(busca()).toHaveFocus();
    expect(endereco).toBe("/conciliacoes/3");
});

it("filtro sem notas diz isso sem falar em busca", async () => {
    abrir("/conciliacoes/3?s=nav");
    const grade = await tabela();
    expect(within(grade).getAllByRole("gridcell")[0]).toHaveTextContent("Nenhuma nota em Não avaliado.");
    expect(screen.queryByRole("button", { name: "Limpar busca" })).not.toBeInTheDocument();
});

it("dá para escolher onde buscar, dentro do campo", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir("/conciliacoes/3?q=Papelaria");
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Buscar em: Todas as chaves" }));
    await usuario.click(await screen.findByRole("menuitemradio", { name: "Fornecedor" }));
    await waitFor(() => expect(ultimoPedido()).toMatchObject({ search: "Papelaria", searchColumn: "col:Fornecedor" }));
    expect(endereco).toContain("c=col%3AFornecedor");
    await waitFor(() => expect(busca()).toHaveFocus());

    await usuario.click(screen.getByRole("button", { name: "Buscar em: Fornecedor" }));
    await usuario.click(await screen.findByRole("menuitemradio", { name: "Todas as chaves" }));
    await waitFor(() => expect(endereco).toBe("/conciliacoes/3?q=Papelaria"));
});

// ---------------------------------------------------------------- colunas

it("o menu Colunas muda a tabela, fica aberto e guarda a escolha da regra", async () => {
    const usuario = abrir();
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Colunas" }));
    const menu = await screen.findByRole("menu");
    const contabil = within(menu).getByRole("group", { name: "Contábil" });
    expect(within(contabil).getAllByRole("menuitemcheckbox").map((i) => i.textContent)).toEqual([
        "Nota",
        "Fornecedor",
        "Data",
        "Documento",
        "Valor",
    ]);
    await usuario.click(within(contabil).getByRole("menuitemcheckbox", { name: "Fornecedor" }));
    expect(menu).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Papelaria Central")).toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem("colunas:7")!)).toEqual({ a: ["nota", "fornecedor"], b: ["nf"] });

    // Em 1024px cabem três: a quarta fica marcada, e o menu diz que ela está sem espaço.
    const item = (nome: string) => within(contabil).getByRole("menuitemcheckbox", { name: nome });
    await usuario.click(item("Data"));
    expect(within(menu).queryByText(/sem espaço/)).not.toBeInTheDocument();
    await usuario.click(item("Documento"));
    expect(item("Documento sem espaço")).toBeChecked();
    expect(within(menu).getByText("As “sem espaço” voltam à tabela quando couberem.")).toBeInTheDocument();
    expect(screen.queryByText("D1")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("colunas:7")!).a).toEqual(["nota", "fornecedor", "data", "doc"]);

    // Abrir lugar traz a que esperava.
    await usuario.click(item("Fornecedor"));
    expect(await screen.findByText("D1")).toBeInTheDocument();
    expect(item("Documento")).toBeChecked();
});

it("em janela menor, desmarcar uma coluna não apaga as que não cabem", async () => {
    localStorage.setItem("colunas:7", JSON.stringify({ a: ["nota", "data", "doc", "fornecedor", "valor"], b: ["nf"] }));
    const usuario = abrir();
    await tabela();
    expect(ultimoPedido().colunasA).toEqual(["nota", "data", "doc"]);
    await usuario.click(screen.getByRole("button", { name: "Colunas" }));
    await usuario.click(await screen.findByRole("menuitemcheckbox", { name: "Data" }));
    expect(JSON.parse(localStorage.getItem("colunas:7")!)).toEqual({ a: ["nota", "doc", "fornecedor", "valor"], b: ["nf"] });
});

it("coluna de valor que não cabe inteira sai da tabela, continua marcada e volta quando há espaço", async () => {
    const [NOTA] = COLUNAS.a;
    servidor.colunas = { ...COLUNAS, a: [NOTA, ...["Valor", "ABS", "Inverter"].map((t) => coluna(t.toLowerCase(), t, false, true))] };
    const milhoes = { nota: "N1", valor: 35557630, abs: 35557630, inverter: -35557630 };
    servidor.notas = [nota(1, { situacao: "dif", valorA: 35557630, valorB: 35557630, a: milhoes })];
    localStorage.setItem("colunas:7", JSON.stringify({ a: ["valor", "abs", "inverter"], b: [] }));
    const usuario = abrir();
    await tabela();
    const titulos = () =>
        screen
            .getAllByRole("columnheader", { hidden: true })
            .map((c) => c.getAttribute("aria-label"))
            .filter((t) => t?.endsWith("contábil"));
    expect(titulos()).toEqual(["Valor, contábil", "ABS, contábil", "Valor, contábil"]);
    await usuario.click(screen.getByRole("button", { name: "Colunas" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Inverter sem espaço" })).toBeChecked();

    window.innerWidth = 1920;
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(titulos()).toEqual(["Valor, contábil", "ABS, contábil", "Inverter, contábil", "Valor, contábil"]);
    expect(screen.queryByText(/sem espaço/)).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("colunas:7")!).a).toEqual(["valor", "abs", "inverter"]);
});

it("coluna guardada que a base não tem não é pedida", async () => {
    localStorage.setItem("colunas:7", JSON.stringify({ a: ["de_outra_base", "fornecedor"], b: ["de_outra_base"] }));
    abrir();
    await tabela();
    expect(ultimoPedido()).toMatchObject({ colunasA: ["fornecedor"], colunasB: ["nf"] });
});

it("sem regra no job, a escolha vale na tela e não é guardada", async () => {
    servidor.job = conciliacao({ config_conciliacao_id: null });
    const usuario = abrir();
    await tabela();
    await usuario.click(screen.getByRole("button", { name: "Colunas" }));
    await usuario.click(await screen.findByRole("menuitemcheckbox", { name: "Fornecedor" }));
    await waitFor(() => expect(screen.getByText("Papelaria Central")).toBeInTheDocument());
    expect(localStorage).toHaveLength(0);
});

it("enquanto a coluna nova não chega, a tabela continua como estava", async () => {
    const usuario = abrir();
    await tabela();
    vi.mocked(fetchNotas).mockImplementation(() => new Promise(() => {}));
    await usuario.click(screen.getByRole("button", { name: "Colunas" }));
    await usuario.click(await screen.findByRole("menuitemcheckbox", { name: "Fornecedor" }));
    expect(ultimoPedido().colunasA).toEqual(["nota", "fornecedor"]);
    const titulos = () => screen.getAllByRole("columnheader", { hidden: true }).map((c) => c.getAttribute("aria-label"));
    expect(titulos()).not.toContain("Fornecedor, contábil");
});

// ---------------------------------------------------------------- outros estados

it.each([
    ["o job", () => vi.mocked(getConciliacao).mockRejectedValue({ response: { status: 404 } })],
    ["o resultado", () => vi.mocked(fetchNotas).mockRejectedValue({ response: { status: 404 } })],
])("se %s não existe, a tela diz e leva a Conciliações", async (_, falhar) => {
    falhar();
    abrir();
    expect(await screen.findByRole("heading", { level: 1, name: "Esta conciliação não existe mais" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Ir para Conciliações" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
});

it.each(["abc", "3.5", "0"])("endereço que não é de conciliação nenhuma (%s) também não existe", async (id) => {
    abrir(`/conciliacoes/${id}`);
    expect(await screen.findByText("Esta conciliação não existe mais")).toBeInTheDocument();
    expect(getConciliacao).not.toHaveBeenCalled();
});

it("outro erro não vira “não existe mais”, e dá para tentar de novo", async () => {
    vi.mocked(getConciliacao).mockRejectedValueOnce({ response: { status: 500, data: { error: "banco ocupado" } } });
    const usuario = abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("banco ocupado");
    expect(screen.queryByText("Esta conciliação não existe mais")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await tabela();
});

it("se uma busca falhar, os filtros e o campo continuam, e dá para tentar de novo", async () => {
    servidor.notas = varias(3, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    await tabela();
    vi.mocked(fetchNotas).mockRejectedValueOnce({ response: { status: 500, data: { error: "sem memória" } } });
    await usuario.type(busca(), "N1");
    expect(await screen.findByRole("alert")).toHaveTextContent("sem memória");
    expect(busca()).toHaveValue("N1");
    expect(busca()).toHaveFocus();
    // As contagens de antes são de outra busca: sem a resposta, não há número nem proporção a mostrar.
    expect(within(screen.getByRole("group", { name: "Situação" })).getAllByRole("button").map((b) => b.textContent!.trim())).toEqual([
        "Com diferença",
        "Não encontrado",
        "Não avaliado",
        "Conciliado",
        "Todas",
    ]);
    expect(screen.queryByRole("img", { name: /com diferença/ })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await tabela();
    await waitFor(() => expect(linhas()).toHaveLength(1));
    expect(filtro("Com diferença 1")).toBeInTheDocument();
    expect(document.body).not.toHaveFocus();
});

it("se uma página falhar sem busca, as contagens continuam certas e o foco vai para Tentar de novo", async () => {
    servidor.notas = varias(70, 1, { situacao: "dif", diferenca: 5 });
    const usuario = abrir();
    await tabela();
    vi.mocked(fetchNotas).mockRejectedValueOnce({ response: { status: 500, data: { error: "sem memória" } } });
    await usuario.click(screen.getByRole("button", { name: "Próxima página" }));
    await screen.findByRole("alert");
    expect(filtro("Com diferença 70")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toHaveFocus();
});

it.each([
    ["PENDING", "queued", "Na fila, começa quando a anterior terminar"],
    ["RUNNING", "queued", "Preparando as bases"],
    ["RUNNING", "aplicando_estorno", "Marcando estornos"],
    ["RUNNING", "aplicando_cancelamento", "Separando notas canceladas"],
    ["RUNNING", "conciliando", "Comparando as duas bases"],
] as const)("%s em %s diz a etapa, sem tabela nem filtros", async (status, pipeline_stage, texto) => {
    servidor.job = conciliacao({ status, pipeline_stage });
    abrir();
    expect(await screen.findByText(texto)).toHaveAttribute("role", "status");
    expect(screen.getByRole("heading", { level: 1, name: "Fornecedores 10/2025" })).toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Situação" })).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(fetchNotas).not.toHaveBeenCalled();
});

it("quando a rodada termina, o resultado aparece sozinho, sem voltar ao carregamento da página", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    servidor.job = conciliacao({ status: "RUNNING", pipeline_stage: "conciliando" });
    let soltar!: () => void;
    const espera = new Promise<void>((ok) => (soltar = ok));
    vi.mocked(fetchNotas).mockImplementation(async (_, f) => {
        await espera;
        return responder(f);
    });
    abrir();
    await screen.findByText("Comparando as duas bases");
    servidor.job = conciliacao({ status: "DONE", pipeline_stage: "done" });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(fetchNotas).toHaveBeenCalled());
    expect(screen.queryByRole("status", { name: "Carregando página" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Fornecedores 10/2025" })).toBeInTheDocument();
    await act(async () => soltar());
    await tabela();
    expect(linhas()).toHaveLength(1);
});

it("rodada que falhou mostra o erro e o caminho para rodar de novo", async () => {
    servidor.job = conciliacao({ status: "FAILED", erro: "Falta a coluna Nota Fiscal na base Razão 223." });
    abrir();
    expect(await screen.findByRole("alert")).toHaveTextContent("Falta a coluna Nota Fiscal na base Razão 223.");
    expect(screen.getByRole("link", { name: "Rodar de novo" })).toHaveAttribute("href", "/conciliacoes/new?de=3");
    expect(screen.queryByText("Esta conciliação não existe mais")).not.toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(fetchNotas).not.toHaveBeenCalled();
});

it.each([[7], [null]])("na que falhou, corrigir as regras aparece como na lista: só com regra de conciliação (%s)", async (config_conciliacao_id) => {
    servidor.job = conciliacao({ status: "FAILED", erro: "Falta a coluna Nota Fiscal na base Razão 223.", config_conciliacao_id });
    abrir();
    await screen.findByRole("alert");
    const corrigir = screen.queryByRole("link", { name: "Corrigir as regras" });
    if (config_conciliacao_id) expect(corrigir).toHaveAttribute("href", "/regras/conciliacao/7");
    else expect(corrigir).not.toBeInTheDocument();
});

// ---------------------------------------------------------------- rodada sem comparar as bases

const isolada = (n: number, grupo: string | null, lado: "a" | "b" = "a") =>
    nota(n, {
        situacao: grupo === "Conciliado_Estorno" ? "conc" : grupo ? "nav" : null,
        grupo,
        valorB: null,
        ...(lado === "a" ? { linhasB: 0 } : { linhasA: 0 }),
    });

it("rodada só de estorno usa a tabela simples, com os grupos que existem", async () => {
    servidor.job = conciliacao({ etapas: ["estorno"], config_conciliacao_id: null });
    servidor.notas = [
        isolada(1, "Conciliado_Estorno"),
        isolada(2, "Conciliado_Estorno"),
        isolada(3, "Documentos estornados"),
        isolada(4, null),
    ];
    const usuario = abrir();
    await tabela();
    const grupos = within(screen.getByRole("group", { name: "Situação" })).getAllByRole("button");
    expect(grupos.map((b) => b.textContent)).toEqual(["Estornadas 2", "Estorno sem par 1", "Sem marca 1", "Todas 4"]);
    expect(filtro("Estornadas 2")).toHaveAttribute("aria-pressed", "true");
    // Só a coluna que a etapa usou não diz qual é a nota: as primeiras da base completam.
    expect(ultimoPedido()).toEqual({
        page: 1,
        grupo: "Conciliado_Estorno",
        lado: "a",
        colunasA: ["nota", "fornecedor", "data", "doc"],
        colunasB: [],
    });
    expect(screen.getByRole("grid").querySelector("[data-espinha]")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Diferença" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fiscal" })).not.toBeInTheDocument();
    expect(rodape()).toHaveTextContent("soma das 2 linhas");
    const grade = screen.getByRole("grid");
    expect(grade).toHaveAttribute("aria-rowcount", "4");
    expect(within(grade).getAllByRole("row").map((l) => l.getAttribute("aria-rowindex"))).toEqual(["1", "2", "3", "4"]);

    await usuario.click(filtro("Sem marca 1"));
    await waitFor(() => expect(linhas()).toHaveLength(1));
    expect(ultimoPedido()).toMatchObject({ grupo: "", lado: "a" });
    expect(endereco).toBe("/conciliacoes/3?s=sem-marca");
});

it("com as duas bases usadas, a tabela simples mostra uma por vez", async () => {
    servidor.job = conciliacao({ etapas: ["estorno", "cancelamento"], config_conciliacao_id: null });
    servidor.notas = [isolada(1, "Conciliado_Estorno"), isolada(2, "NF Cancelada", "b"), isolada(3, null, "b")];
    const usuario = abrir();
    await tabela();
    expect(filtro("Contábil")).toHaveAttribute("aria-pressed", "true");
    await usuario.click(filtro("Fiscal"));
    await waitFor(() => expect(filtro("Canceladas 1")).toHaveAttribute("aria-pressed", "true"));
    expect(ultimoPedido()).toEqual({ page: 1, grupo: "NF Cancelada", lado: "b", colunasA: [], colunasB: ["nf", "cfop"] });
    expect(endereco).toBe("/conciliacoes/3?l=b");
    // Só cancelamento não lê valor nenhum da fiscal.
    expect(screen.queryByRole("columnheader", { name: "Valor, fiscal" })).not.toBeInTheDocument();
    await usuario.click(filtro("Contábil"));
    await waitFor(() => expect(filtro("Estornadas 1")).toHaveAttribute("aria-pressed", "true"));
    expect(endereco).toBe("/conciliacoes/3");
});
