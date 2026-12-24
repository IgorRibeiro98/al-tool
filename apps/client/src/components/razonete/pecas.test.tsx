import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Download, Trash2 } from "lucide-react";
import { Profiler, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { motivo, pendentes, SITUACOES, totalDeNotas } from "@/lib/situacao";
import { AreaTracejada } from "./AreaTracejada";
import { CabecalhoPagina } from "./CabecalhoPagina";
import { CampoDeEscolha } from "./CampoDeEscolha";
import { DialogoConfirmar } from "./DialogoConfirmar";
import { MenuAcoes } from "./MenuAcoes";
import { PainelLateral } from "./PainelLateral";
import { RazoneteCabecalho, RazoneteLinha } from "./Razonete";
import { BarraProporcional, MarcaSituacao } from "./Situacao";

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** Diálogo de exclusão aberto por um botão, como nas telas. */
function Exclusao({ aoConfirmar, digitar }: { aoConfirmar: () => Promise<unknown> | void; digitar?: string }) {
    const [aberto, setAberto] = useState(false);
    return (
        <>
            <button onClick={() => setAberto(true)}>Abrir</button>
            <DialogoConfirmar
                aberto={aberto}
                aoFechar={() => setAberto(false)}
                titulo="Excluir Fornecedores 10/2025?"
                confirmar="Excluir conciliação"
                aoConfirmar={aoConfirmar}
                digitar={digitar}
            >
                Apaga o resultado e o ZIP. Bases e regras continuam.
            </DialogoConfirmar>
        </>
    );
}

async function abrirExclusao(props: Parameters<typeof Exclusao>[0]) {
    const usuario = userEvent.setup();
    render(<Exclusao {...props} />);
    await usuario.click(screen.getByRole("button", { name: "Abrir" }));
    return usuario;
}
const manter = () => screen.getByRole("button", { name: "Manter" });
const excluir = () => screen.getByRole("button", { name: "Excluir conciliação" });

function promessa() {
    let resolver!: () => void;
    let rejeitar!: (erro: Error) => void;
    const p = new Promise<void>((ok, falha) => {
        resolver = ok;
        rejeitar = falha;
    });
    return { p, resolver, rejeitar };
}

it("foco começa em Manter e Esc fecha sem confirmar", async () => {
    const aoFechar = vi.fn();
    const aoConfirmar = vi.fn();
    render(
        <DialogoConfirmar aberto aoFechar={aoFechar} titulo="Excluir base?" confirmar="Excluir base" aoConfirmar={aoConfirmar}>
            Apaga a base e o arquivo guardado.
        </DialogoConfirmar>,
    );
    expect(manter()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(aoFechar).toHaveBeenCalled();
    expect(aoConfirmar).not.toHaveBeenCalled();
});

it("quem chama escolhe o ícone e o tom do que não apaga nada; sem escolher, é a lixeira em vermelho", () => {
    const dialogo = (props: Partial<Parameters<typeof DialogoConfirmar>[0]>) => (
        <DialogoConfirmar aberto aoFechar={vi.fn()} titulo="Título" confirmar="Confirmar" aoConfirmar={vi.fn()} {...props}>
            Texto.
        </DialogoConfirmar>
    );
    const icone = () => screen.getByRole("button", { name: "Confirmar" }).querySelector("svg")!;
    const { rerender } = render(dialogo({}));
    expect(icone()).toHaveClass("lucide-trash2", "text-marca-erro");
    rerender(dialogo({ icone: Download, tom: "neutro" }));
    expect(icone()).toHaveClass("lucide-download");
    expect(icone()).not.toHaveClass("text-marca-erro");
    rerender(dialogo({ icone: null }));
    expect(icone()).toBeNull();
});

it("clique duplo confirma uma vez", async () => {
    const aoConfirmar = vi.fn(() => promessa().p);
    const usuario = await abrirExclusao({ aoConfirmar });
    await usuario.dblClick(excluir());
    expect(aoConfirmar).toHaveBeenCalledTimes(1);
});

it("o segundo clique durante o fechamento não confirma de novo", async () => {
    // Com uma animação de saída, o Radix deixa o diálogo na tela até ela acabar.
    render(<style>{"[data-state=closed] { animation-name: saida; }"}</style>);
    const aoConfirmar = vi.fn(async () => {});
    const usuario = await abrirExclusao({ aoConfirmar });
    await usuario.click(excluir());
    const botao = await waitFor(() => {
        const b = within(document.querySelector<HTMLElement>("[role=alertdialog][data-state=closed]")!).getByText("Excluir conciliação");
        return b.closest("button")!;
    });
    fireEvent.click(botao);
    expect(aoConfirmar).toHaveBeenCalledTimes(1);
});

it("enquanto confirma, trava os botões e não fecha; fecha quando termina", async () => {
    const { p, resolver } = promessa();
    const usuario = await abrirExclusao({ aoConfirmar: () => p });
    await usuario.click(excluir());
    expect(manter()).toBeDisabled();
    expect(excluir()).toBeDisabled();
    await usuario.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    resolver();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});

it("se falhar, continua aberto, volta a aceitar cliques e deixa o erro registrado", async () => {
    const registro = vi.spyOn(console, "error").mockImplementation(() => {});
    const erro = new Error("sem resposta");
    const aoConfirmar = vi.fn(() => Promise.reject(erro));
    const usuario = await abrirExclusao({ aoConfirmar });
    await usuario.click(excluir());
    await waitFor(() => expect(excluir()).toBeEnabled());
    expect(manter()).toBeEnabled();
    expect(registro).toHaveBeenCalledWith(expect.any(String), erro);
    await usuario.click(excluir());
    expect(aoConfirmar).toHaveBeenCalledTimes(2);
});

it("se falhar, o foco volta para Manter", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { p, rejeitar } = promessa();
    const usuario = await abrirExclusao({ aoConfirmar: () => p });
    await usuario.click(excluir());
    expect(manter()).toBeDisabled();
    rejeitar(new Error("sem resposta"));
    await waitFor(() => expect(manter()).toHaveFocus());
});

it('com digitar="APAGAR" o botão só libera com o texto exato', async () => {
    const usuario = await abrirExclusao({ aoConfirmar: vi.fn(), digitar: "APAGAR" });
    const campo = screen.getByRole("textbox", { name: "Digite APAGAR para confirmar" });
    expect(manter()).toHaveFocus();
    expect(excluir()).toBeDisabled();
    await usuario.type(campo, "apagar");
    expect(excluir()).toBeDisabled();
    await usuario.clear(campo);
    await usuario.type(campo, "APAGAR");
    expect(excluir()).toBeEnabled();
});

it("ao reabrir, o texto digitado antes não vale", async () => {
    const usuario = await abrirExclusao({ aoConfirmar: vi.fn(), digitar: "APAGAR" });
    await usuario.type(screen.getByRole("textbox"), "APAGAR");
    await usuario.click(manter());
    await usuario.click(screen.getByRole("button", { name: "Abrir" }));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(excluir()).toBeDisabled();
});

it("ao fechar, o foco volta para quem abriu o diálogo", async () => {
    const usuario = await abrirExclusao({ aoConfirmar: vi.fn() });
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Abrir" })).toHaveFocus());
});

/** Uma linha com menu, e a exclusão aberta por um item dele. */
function LinhaComMenu() {
    const [aberto, setAberto] = useState(false);
    const [existe, setExiste] = useState(true);
    return (
        <main tabIndex={-1}>
            {existe && (
                <MenuAcoes
                    rotulo="Mais ações"
                    itens={[{ rotulo: "Excluir base", icone: Trash2, aoEscolher: () => setAberto(true), destrutivo: true }]}
                />
            )}
            <DialogoConfirmar
                aberto={aberto}
                aoFechar={() => setAberto(false)}
                titulo="Excluir Razão 223?"
                confirmar="Excluir base"
                aoConfirmar={() => setExiste(false)}
            >
                Apaga a base e o arquivo guardado.
            </DialogoConfirmar>
        </main>
    );
}

/** O jsdom não anima nem tem `CSS.escape`: avisa o Radix que a animação de saída acabou. */
function acabarAnimacao(elemento: Element) {
    vi.stubGlobal("CSS", { escape: (nome: string) => nome });
    const fim = createEvent.animationEnd(elemento);
    Object.defineProperty(fim, "animationName", { value: "saida" });
    fireEvent(elemento, fim);
}

async function abrirPeloMenu() {
    // Com a animação de saída, o menu ainda está na tela, com o foco no item, quando o diálogo abre.
    render(<style>{"[role=menu][data-state=closed] { animation-name: saida; }"}</style>);
    const usuario = userEvent.setup();
    render(<LinhaComMenu />);
    await usuario.click(screen.getByRole("button", { name: "Mais ações" }));
    await usuario.click(await screen.findByRole("menuitem", { name: "Excluir base" }));
    await waitFor(() => expect(manter()).toHaveFocus());
    acabarAnimacao(document.querySelector("[role=menu][data-state=closed]")!);
    await waitFor(() => expect(document.querySelector("[role=menu]")).not.toBeInTheDocument());
    expect(manter()).toHaveFocus();
    return usuario;
}

it("diálogo aberto por um item de menu devolve o foco ao botão do menu", async () => {
    const usuario = await abrirPeloMenu();
    await usuario.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Mais ações" })).toHaveFocus());
});

it("se quem abriu o diálogo foi apagado, o foco vai para a página", async () => {
    const usuario = await abrirPeloMenu();
    await usuario.click(screen.getByRole("button", { name: "Excluir base" }));
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
});

/** Uma lista em que cada linha se exclui, e o botão que sobra quando ela fica vazia. */
function ListaComExclusao({ nomes, aoExcluir }: { nomes: string[]; aoExcluir?: (resto: string[]) => string[] }) {
    const [itens, setItens] = useState(nomes);
    const [excluindo, setExcluindo] = useState("");
    const [aberto, setAberto] = useState(false);
    const excluir = () => {
        const resto = itens.filter((nome) => nome !== excluindo);
        setItens(aoExcluir?.(resto) ?? resto);
    };
    return (
        <main tabIndex={-1}>
            <button {...FOCO_DA_LISTA}>Nova</button>
            <button>Sem marca</button>
            {itens.map((nome) => (
                <div key={nome}>
                    <button {...FOCO_DA_LISTA}>{nome}</button>
                    <button
                        onClick={() => {
                            setExcluindo(nome);
                            setAberto(true);
                        }}
                    >
                        Excluir {nome}
                    </button>
                </div>
            ))}
            <DialogoConfirmar aberto={aberto} aoFechar={() => setAberto(false)} titulo="Excluir?" confirmar="Confirmar" aoConfirmar={excluir}>
                Apaga a linha.
            </DialogoConfirmar>
        </main>
    );
}

it.each([
    ["do meio: a seguinte", ["A", "B", "C"], "B", "C", undefined],
    ["a última: a anterior", ["A", "B", "C"], "C", "B", undefined],
    ["a última, e outra veio no lugar dela: a que veio", ["A", "B"], "B", "C", (resto: string[]) => [...resto, "C"]],
    ["a do meio, e a anterior sumiu junto: a seguinte", ["A", "B", "C"], "B", "C", () => ["C"]],
    ["a única: o que está marcado antes da lista", ["A"], "A", "Nova", undefined],
])("numa lista, o foco de quem foi excluído vai para o lugar dele; %s", async (_, nomes, excluida, destino, aoExcluir) => {
    const usuario = userEvent.setup();
    render(<ListaComExclusao nomes={nomes} aoExcluir={aoExcluir} />);
    await usuario.click(screen.getByRole("button", { name: `Excluir ${excluida}` }));
    await usuario.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(screen.getByRole("button", { name: destino })).toHaveFocus());
});

it("numa lista, Manter devolve o foco a quem abriu", async () => {
    const usuario = userEvent.setup();
    render(<ListaComExclusao nomes={["A", "B"]} />);
    await usuario.click(screen.getByRole("button", { name: "Excluir A" }));
    await usuario.click(manter());
    await waitFor(() => expect(screen.getByRole("button", { name: "Excluir A" })).toHaveFocus());
});

it("quem excluiu fora de uma lista e foi parar numa fica com o foco na página", async () => {
    function Telas() {
        const [aberto, setAberto] = useState(false);
        const [excluida, setExcluida] = useState(false);
        return (
            <main tabIndex={-1}>
                {excluida ? <button key="lista" {...FOCO_DA_LISTA}>Nova</button> : <button key="item" onClick={() => setAberto(true)}>Abrir</button>}
                <DialogoConfirmar
                    aberto={aberto}
                    aoFechar={() => setAberto(false)}
                    titulo="Excluir?"
                    confirmar="Confirmar"
                    aoConfirmar={() => setExcluida(true)}
                >
                    Apaga o que está aberto.
                </DialogoConfirmar>
            </main>
        );
    }
    const usuario = userEvent.setup();
    render(<Telas />);
    await usuario.click(screen.getByRole("button", { name: "Abrir" }));
    await usuario.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
});

it("o painel lateral tem título e botão de fechar com nome", async () => {
    const aoFechar = vi.fn();
    render(
        <PainelLateral titulo="Exportar" aberto aoFechar={aoFechar} rodape={<button>Gerar ZIP</button>}>
            <p>Escolha o que vai no arquivo.</p>
        </PainelLateral>,
    );
    const painel = screen.getByRole("dialog", { name: "Exportar" });
    expect(within(painel).getByRole("button", { name: "Gerar ZIP" })).toBeInTheDocument();
    await userEvent.click(within(painel).getByRole("button", { name: "Fechar" }));
    expect(aoFechar).toHaveBeenCalledTimes(1);
});

it("item destrutivo do menu chama a ação", async () => {
    const excluirConciliacao = vi.fn();
    const usuario = userEvent.setup();
    render(
        <MenuAcoes
            rotulo="Mais ações"
            itens={[
                { rotulo: "Exportar", icone: Download, aoEscolher: vi.fn() },
                "separador",
                { rotulo: "Excluir conciliação", icone: Trash2, aoEscolher: excluirConciliacao, destrutivo: true },
            ]}
        />,
    );
    await usuario.tab();
    expect(screen.getByRole("button", { name: "Mais ações" })).toHaveFocus();
    await usuario.keyboard("{Enter}");
    expect(await screen.findByRole("menuitem", { name: "Exportar" })).toHaveFocus();
    await usuario.keyboard("{ArrowDown}{Enter}");
    expect(excluirConciliacao).toHaveBeenCalledTimes(1);
    expect(excluirConciliacao).toHaveBeenCalledWith(); // sem o evento do menu
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("item desabilitado do menu não chama a ação", async () => {
    const exportar = vi.fn();
    const usuario = userEvent.setup({ pointerEventsCheck: 0 });
    render(<MenuAcoes rotulo="Mais ações" itens={[{ rotulo: "Exportar", icone: Download, aoEscolher: exportar, desabilitado: true }]} />);
    await usuario.click(screen.getByRole("button", { name: "Mais ações" }));
    await usuario.click(await screen.findByRole("menuitem", { name: "Exportar" }));
    expect(exportar).not.toHaveBeenCalled();
});

it("item do menu com motivo não faz nada, e o teclado chega a ele para ler por quê", async () => {
    const excluir = vi.fn();
    const usuario = userEvent.setup();
    const itens = [{ rotulo: "Excluir", icone: Trash2, aoEscolher: excluir, motivo: "Espere terminar" }];
    render(<MenuAcoes rotulo="Mais ações" itens={itens} />);
    await usuario.tab();
    await usuario.keyboard("{Enter}");
    const item = await screen.findByRole("menuitem", { name: /Excluir.*Espere terminar/ });
    expect(item).toHaveFocus();
    expect(item).toHaveAttribute("aria-disabled", "true");
    await usuario.keyboard("{Enter}");
    expect(excluir).not.toHaveBeenCalled();
    expect(item).toBeInTheDocument();
});

const arquivo = new File(["nota;valor"], "razao_122025.csv", { type: "text/csv" });

it("a área tracejada recebe arquivos soltos e avisa enquanto eles passam por cima", () => {
    const aoSoltar = vi.fn();
    render(<AreaTracejada aoSoltar={aoSoltar}>Solte o arquivo contábil</AreaTracejada>);
    const area = screen.getByText("Solte o arquivo contábil");
    const dataTransfer = { types: ["Files"], files: [arquivo] };

    fireEvent.dragEnter(area, { dataTransfer });
    expect(area).toHaveAttribute("data-sobre");
    fireEvent.dragLeave(area, { dataTransfer });
    expect(area).not.toHaveAttribute("data-sobre");

    const passar = createEvent.dragOver(area, { dataTransfer });
    fireEvent(area, passar);
    expect(passar.defaultPrevented).toBe(true); // sem isto o navegador recusa soltar
    fireEvent.drop(area, { dataTransfer });
    expect(aoSoltar).toHaveBeenCalledWith([arquivo]);
    expect(area).not.toHaveAttribute("data-sobre");
});

it("a área tracejada ignora o que não é arquivo", () => {
    const aoSoltar = vi.fn();
    render(<AreaTracejada aoSoltar={aoSoltar}>Solte o arquivo contábil</AreaTracejada>);
    const area = screen.getByText("Solte o arquivo contábil");
    const dataTransfer = { types: ["text/plain"], files: [] };
    fireEvent.dragEnter(area, { dataTransfer });
    expect(area).not.toHaveAttribute("data-sobre");
    fireEvent.drop(area, { dataTransfer });
    expect(aoSoltar).not.toHaveBeenCalled();
});

it("a área tracejada só é botão quando há o que clicar, e atende ao teclado", async () => {
    const aoClicar = vi.fn();
    const usuario = userEvent.setup();
    const { rerender } = render(<AreaTracejada>Importar 12/2025</AreaTracejada>);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<AreaTracejada aoClicar={aoClicar}>Importar 12/2025</AreaTracejada>);
    await usuario.click(screen.getByRole("button", { name: "Importar 12/2025" }));
    await usuario.keyboard("{Enter}");
    await usuario.keyboard(" ");
    expect(aoClicar).toHaveBeenCalledTimes(3);
});

it("a barra diz as quantidades em texto", () => {
    render(<BarraProporcional contagem={{ dif: 1, nao: 2, nav: 0, conc: 3 }} />);
    expect(
        screen.getByRole("img", { name: "1 com diferença, 2 não encontradas, 0 não avaliadas, 3 conciliadas" }),
    ).toBeInTheDocument();
});

it("a barra usa o singular e separa os milhares", () => {
    render(<BarraProporcional contagem={{ dif: 0, nao: 1, nav: 1, conc: 1655 }} destaque="nao" />);
    expect(
        screen.getByRole("img", { name: "0 com diferença, 1 não encontrada, 1 não avaliada, 1.655 conciliadas" }),
    ).toBeInTheDocument();
});

it("a marca de situação não é lida: o texto ao lado já diz", () => {
    const { container } = render(<MarcaSituacao situacao="dif" />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
});

it("o T é uma tabela para leitor de tela", () => {
    render(
        <div role="table" aria-label="Bases">
            <RazoneteCabecalho esquerda="Contábil" centro="Período" direita="Fiscal" />
            <RazoneteLinha esquerda="Razão 223" centro="12/2025" direita="Livro de Entradas" />
        </div>,
    );
    const [cabecalho, linha] = within(screen.getByRole("table", { name: "Bases" })).getAllByRole("row");
    expect(within(cabecalho).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Contábil", "Período", "Fiscal"]);
    expect(within(linha).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Razão 223", "12/2025", "Livro de Entradas"]);
});

it("o cabeçalho do T diz quantas colunas cada parte cobre", () => {
    render(<RazoneteCabecalho esquerda="Contábil" direita="Fiscal" vaos={[3, 1, 4]} aria-rowindex={1} />);
    expect(screen.getAllByRole("columnheader").map((c) => c.getAttribute("aria-colspan"))).toEqual(["3", "1", "4"]);
    expect(screen.getByRole("row")).toHaveAttribute("aria-rowindex", "1");
});

it("onde o T é um formulário, ele não é lido como tabela", () => {
    render(
        <>
            <RazoneteCabecalho semTabela esquerda="Contábil" direita="Fiscal" />
            <RazoneteLinha semTabela esquerda="Razão 223" centro="Base da regra" direita="" />
        </>,
    );
    for (const papel of ["row", "cell", "columnheader"]) expect(screen.queryByRole(papel)).not.toBeInTheDocument();
    expect(screen.getByText("Base da regra")).toBeInTheDocument();
});

it("num formulário, as opções que chegam depois do valor não apagam a escolha", () => {
    const aoEscolher = vi.fn();
    const campo = (opcoes: Array<{ valor: string; texto: string }>) => (
        <form>
            <CampoDeEscolha rotulo="Coluna" valor="valor" sumiu="valor" opcoes={opcoes} aoEscolher={aoEscolher} />
        </form>
    );
    const { rerender } = render(campo([]));
    rerender(campo([{ valor: "valor", texto: "Valor" }]));
    expect(screen.getByRole("combobox", { name: "Coluna" })).toHaveTextContent("Valor");
    expect(aoEscolher).not.toHaveBeenCalled();
});

/** O jsdom não tem `PointerEvent`: o evento sairia sem o botão e sem o tipo. */
const apertar = (campo: HTMLElement, pointerType: string) =>
    fireEvent(campo, Object.assign(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }), { pointerType }));

// O Radix mede a lista assim que ela aparece: vazia, ela caberia em qualquer canto e ficaria espremida nele.
it.each([
    ["mouse", (campo: HTMLElement) => apertar(campo, "mouse")],
    [
        "toque",
        (campo: HTMLElement) => {
            apertar(campo, "touch");
            fireEvent.click(campo);
        },
    ],
    [
        "teclado",
        (campo: HTMLElement) => {
            act(() => campo.focus());
            fireEvent.keyDown(campo, { key: "Enter" });
        },
    ],
])("a lista de escolha já aparece com as opções, pelo %s", (_, abrir) => {
    const quantas: number[] = [];
    const contar = () => document.querySelector("[role=listbox]") && quantas.push(document.querySelectorAll("[role=option]").length);
    const opcoes = ["Data", "Valor", "Fornecedor"].map((texto) => ({ valor: texto, texto }));
    render(
        <Profiler id="lista" onRender={contar}>
            <CampoDeEscolha rotulo="Coluna" valor="" opcoes={opcoes} aoEscolher={() => {}} />
        </Profiler>,
    );
    expect(document.querySelectorAll("option").length).toBeLessThan(3);
    abrir(screen.getByRole("combobox", { name: "Coluna" }));
    expect(quantas[0]).toBe(3);
});

it("o cabeçalho da página traz o título e as ações", () => {
    render(
        <CabecalhoPagina titulo="Conciliações" apoio="A base contábil de 12/2025 ainda não tem par fiscal.">
            <button>Nova conciliação</button>
        </CabecalhoPagina>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Conciliações" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nova conciliação" })).toBeInTheDocument();
});

it("as situações vêm da que pede ação à resolvida", () => {
    expect(SITUACOES.map((s) => [s.id, s.nome])).toEqual([
        ["dif", "Com diferença"],
        ["nao", "Não encontrado"],
        ["nav", "Não avaliado"],
        ["conc", "Conciliado"],
    ]);
});

it("pendente é tudo o que não é Conciliado", () => {
    const contagem = { dif: 143, nao: 192, nav: 45, conc: 1655 };
    expect(pendentes(contagem)).toBe(380);
    expect(totalDeNotas(contagem)).toBe(2035);
});

it.each([
    ["Encontrado com diferença, BASE A MAIOR", { a: true, b: true }, "Nota", "A nota bate, o valor não. Casou por Nota."],
    ["Encontrado com diferença, BASE B MAIOR", { a: true, b: true }, null, "A nota bate, o valor não."],
    ["Diferença Imaterial", { a: true, b: true }, "Nota", "A diferença está dentro do valor aceito na regra."],
    ["Não encontrado", { a: true, b: false }, null, "Só existe na contábil."],
    ["Não encontrado", { a: false, b: true }, null, "Só existe na fiscal."],
    ["Sem chave", { a: true, b: false }, null, "Falta o dado da chave nesta linha."],
    ["Documentos estornados", { a: true, b: false }, null, "Cita um estorno, mas não achou o par que zera."],
    ["NF Cancelada", { a: false, b: true }, null, "Nota cancelada na base fiscal."],
    ["Valor ilegível", { a: true, b: false }, null, "O valor não é um número."],
    ["Conciliado", { a: true, b: true }, "Nota e Valor", "A nota e o valor batem. Casou por Nota e Valor."],
    ["Conciliado", { a: true, b: true }, null, "A nota e o valor batem."],
    ["Conciliado_Estorno", { a: true, b: false }, null, "Estornada: soma zero com o par."],
    [null, { a: true, b: false }, null, "Nenhuma etapa desta rodada marcou esta linha."],
])("motivo de %s", (grupo, lados, chave, texto) => {
    expect(motivo(grupo, lados, chave)).toBe(texto);
});
