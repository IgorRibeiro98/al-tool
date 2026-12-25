import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent as TeclaNoPainel, type ReactNode } from "react";
import { MarcaSituacao } from "@/components/razonete/Situacao";
import { RazoneteLinha } from "@/components/razonete/Razonete";
import { Button } from "@/components/ui/button";
import { mensagemDoErro, useNota } from "@/hooks/useNotas";
import { LADOS, type Lado } from "@/lib/bases";
import { inteiro, valor } from "@/lib/formato";
import { motivo } from "@/lib/situacao";
import { livreParaAtalho } from "@/lib/teclado";
import { cn } from "@/lib/utils";
import type { CampoDaNota, FiltroNotas, LinhaDaNota, Nota, NotaDetalhe, PaginaDeNotas } from "@/services/notasService";
import { NOMES_DOS_LADOS } from "./filtros";
import { partesDoT, textoDe } from "./medidas";

type Props = {
    id: number;
    nota: Nota;
    /** A página e o pedido de onde a nota veio. */
    pagina: PaginaDeNotas;
    pedido: FiltroNotas;
    /** Sem comparação não há campo a campo: fica só o porquê. */
    comparou: boolean;
    bases: JobConciliacao["bases"];
    aberto: boolean;
    aoAlternar: () => void;
};

/** A nota selecionada: por que ela está ali e, aberto, a comparação campo a campo. */
export function PainelNota(props: Props) {
    const { pagina, nota, comparou } = props;
    const titulo = tituloDa(nota, pagina.colunas) ?? (comparou ? "Nota selecionada" : "Linha selecionada");
    if (comparou) return <Comparacao {...props} titulo={titulo} />;
    return (
        <Moldura>
            <Cabecalho nota={nota} titulo={titulo} />
        </Moldura>
    );
}

function Comparacao({ id, nota, titulo, pagina, pedido, bases, aberto, aoAlternar }: Props & { titulo: string }) {
    const detalhe = useNota(id, nota.id, { colunasA: pedido.colunasA, colunasB: pedido.colunasB });
    const { dados } = detalhe;
    // O nome é da chave, e não da nota: visto uma vez, serve para todas as que casaram por ela.
    const nomes = useRef(new Map<string, string>());
    if (dados?.chave && dados.nomeDaChave) nomes.current.set(dados.chave, dados.nomeDaChave);

    const corpo = useRef<HTMLDivElement>(null);
    const botao = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const aoTeclar = (e: KeyboardEvent) => {
            if (e.key !== "Enter" || e.repeat || e.shiftKey || !livreParaAtalho(e)) return;
            if ((e.target as Element).closest?.("button, a, [role=button]")) return; // o Enter é dele
            e.preventDefault();
            // O foco pode estar no que vai sumir.
            if (corpo.current?.contains(document.activeElement)) botao.current?.focus();
            aoAlternar();
        };
        document.addEventListener("keydown", aoTeclar);
        return () => document.removeEventListener("keydown", aoTeclar);
    }, [aoAlternar]);

    const Seta = aberto ? ChevronDown : ChevronUp;
    return (
        <Moldura>
            <Cabecalho nota={nota} titulo={titulo} nomeDaChave={nota.chave && nomes.current.get(nota.chave)}>
                <Button
                    ref={botao}
                    variant="ghost"
                    className="h-7 shrink-0 gap-1.5 px-2"
                    aria-expanded={aberto}
                    aria-keyshortcuts="Enter"
                    title="Enter"
                    onClick={aoAlternar}
                >
                    <Seta />
                    {aberto ? "Recolher" : "Comparar campos"}
                </Button>
            </Cabecalho>
            {aberto && (
                // A altura é uma só, haja o que houver dentro: a tabela não anda quando a nota muda.
                <div
                    key={nota.id}
                    ref={corpo}
                    onKeyDown={rolarComTeclas}
                    className="h-[clamp(84px,20vh,216px)] overflow-y-auto border-t bg-background px-5 [scrollbar-color:hsl(var(--linha))_transparent] [scrollbar-width:thin]"
                >
                    {dados ? (
                        <Campos dados={dados} pagina={pagina} pedido={pedido} bases={bases} />
                    ) : (
                        detalhe.erro && (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                                <p role="alert" className="[overflow-wrap:anywhere]">
                                    Não foi possível ler os campos desta nota. {mensagemDoErro(detalhe.erro)}
                                </p>
                                <Button
                                    variant="outline"
                                    className="h-8 px-3"
                                    onClick={() => {
                                        botao.current?.focus(); // este some enquanto busca
                                        void detalhe.tentarDeNovo();
                                    }}
                                >
                                    Tentar de novo
                                </Button>
                            </div>
                        )
                    )}
                </div>
            )}
        </Moldura>
    );
}

function Moldura({ children }: { children: ReactNode }) {
    return (
        <section aria-label="Nota selecionada" className="mt-2 shrink-0 border-t bg-card">
            {children}
        </section>
    );
}

function Tecla({ children }: { children: ReactNode }) {
    return <kbd className="min-w-5 rounded border border-linha px-1 text-center font-sans leading-[18px]">{children}</kbd>;
}

type CabecalhoProps = { nota: Nota; titulo: string; nomeDaChave?: string | null; children?: ReactNode };

function Cabecalho({ nota, titulo, nomeDaChave, children }: CabecalhoProps) {
    const porque = motivo(nota.grupo, { a: nota.linhasA > 0, b: nota.linhasB > 0 }, nomeDaChave);
    return (
        <div className="flex min-h-10 items-center gap-2.5 px-5 py-1.5">
            {nota.situacao && <MarcaSituacao situacao={nota.situacao} />}
            <h2 className="titulo max-w-[40%] shrink-0 truncate text-base leading-6" title={titulo}>
                {titulo}
            </h2>
            <p className="min-w-0 flex-1 truncate leading-5 text-muted-foreground" title={porque}>
                {porque}
            </p>
            <span aria-hidden="true" className="flex shrink-0 gap-1 text-[13px] leading-5 text-muted-foreground">
                <Tecla>↑</Tecla>
                <Tecla>↓</Tecla>
            </span>
            {children}
        </div>
    );
}

/** O nome e o valor da primeira coluna preenchida, na ordem em que as da chave vêm antes. */
function tituloDa(nota: Nota, colunas: PaginaDeNotas["colunas"]): string | null {
    for (const lado of LADOS) {
        for (const coluna of colunas[lado]) {
            const texto = textoDe(coluna, nota[lado]?.[coluna.nome]);
            if (texto) return `${coluna.titulo} ${texto}`;
        }
    }
    return null;
}

/** Quando o próprio painel tem o foco, as teclas de andar rolam o que não coube, em vez de trocar a nota. */
function rolarComTeclas(e: TeclaNoPainel<HTMLDivElement>) {
    const { currentTarget: painel, target, key } = e;
    const { clientHeight: visivel, scrollHeight: inteiro } = painel;
    const passo = { ArrowDown: 40, ArrowUp: -40, PageDown: visivel, PageUp: -visivel, Home: -inteiro, End: inteiro }[key];
    if (target !== painel || !passo || inteiro <= visivel) return;
    e.preventDefault();
    painel.scrollBy({ top: passo });
}

const ALTURA_DO_CAMPO = "min-h-[26px]";
const CELULA = "h-full px-2 py-[3px] leading-5 [overflow-wrap:anywhere]";
const DIVERGE = "bg-warning/[.17] font-semibold";

function Campos({ dados, pagina, pedido, bases }: { dados: NotaDetalhe } & Pick<Props, "pagina" | "pedido" | "bases">) {
    const partes = partesDoT(pagina, pedido);
    const totais = { a: dados.totalA, b: dados.totalB };
    const linhas = { a: dados.linhasA, b: dados.linhasB };
    const comLista = LADOS.filter((l) => totais[l] > 1);
    /** De qual das bases a linha veio, quando o lado juntou mais de uma. */
    const periodos = LADOS.map((l) => {
        const so = totais[l] === 1 && (bases?.[l].length ?? 0) > 1 ? linhas[l][0] : null;
        return so && (so.periodo ?? so.base);
    });
    // O que é só de um lado que tem várias linhas está na lista delas, linha por linha.
    const campos = dados.campos.filter((c) => (c.tituloA ?? c.tituloB) && !(comLista.includes("a") && !c.tituloB) && !(comLista.includes("b") && !c.tituloA));
    // O valor primeiro, com as linhas que ele soma logo abaixo; depois o que se comparou, e por fim o que não.
    const doValor = campos.filter((c) => c.valor);
    const pares = campos.filter((c) => !c.valor && c.tituloA && c.tituloB);
    const soltos = campos.filter((c) => !c.valor && !(c.tituloA && c.tituloB));
    if (periodos.some(Boolean)) {
        soltos.push({ tituloA: "Período", tituloB: null, a: periodos[0], b: periodos[1], igual: null, valor: false });
    }

    const linhaDe = (c: CampoDaNota, i: number) => {
        const diverge = c.igual === false;
        const lado = (l: Lado) => (
            <div role="cell" className={cn(CELULA, l === "a" && "text-right", c.valor && "font-semibold", diverge && DIVERGE)}>
                {textoDoCampo(c[l])}
                {!c.valor && c[l] != null && totais[l] > 1 && (
                    <span className="ml-1.5 font-semibold" title="Este é o da primeira linha. As outras estão na lista.">
                        +{inteiro(totais[l] - 1)}
                    </span>
                )}
            </div>
        );
        return (
            <RazoneteLinha
                key={i}
                dividida
                colunas={partes}
                className={ALTURA_DO_CAMPO}
                esquerda={lado("a")}
                centro={
                    <div role="cell" className={cn(CELULA, "text-balance text-center text-[13px]", diverge ? DIVERGE : "text-muted-foreground")}>
                        {diverge && (
                            <span className="mr-1.5 inline-block">
                                <MarcaSituacao situacao="dif" />
                            </span>
                        )}
                        {nomeDoCampo(c, pagina.sinalInvertido)}
                        {diverge && <span className="sr-only">, não bate</span>}
                    </div>
                }
                direita={lado("b")}
            />
        );
    };

    return (
        <div role="table" aria-label="Campos da nota" className="flex min-h-full flex-col text-sm">
            <div role="row" className="sr-only">
                <span role="columnheader">Contábil</span>
                <span role="columnheader">Campo</span>
                <span role="columnheader">Fiscal</span>
            </div>
            {doValor.map(linhaDe)}
            {comLista.length > 0 && (
                <RazoneteLinha
                    dividida
                    colunas={partes}
                    esquerda={<div role="cell">{totais.a > 1 && <Linhas lado="a" linhas={linhas.a} pagina={pagina} pedido={pedido} bases={bases} />}</div>}
                    centro={
                        <div role="cell" className={cn(CELULA, "text-center text-[13px] text-muted-foreground")}>
                            {comLista.map((l) => (
                                <p key={l}>
                                    {quantasLinhas(linhas[l].length, totais[l])}
                                    {comLista.length > 1 && ` na ${NOMES_DOS_LADOS[l].toLowerCase()}`}
                                </p>
                            ))}
                        </div>
                    }
                    direita={<div role="cell">{totais.b > 1 && <Linhas lado="b" linhas={linhas.b} pagina={pagina} pedido={pedido} bases={bases} />}</div>}
                />
            )}
            {[...pares, ...soltos].map(linhaDe)}
            {/* A espinha desce até o fim, quando os campos não enchem o painel. */}
            <div aria-hidden="true" className="grid flex-1" style={{ gridTemplateColumns: partes }}>
                <div className="col-start-2 border-x-2 border-foreground" />
            </div>
        </div>
    );
}

const quantasLinhas = (vieram: number, total: number) =>
    vieram < total ? `${inteiro(vieram)} de ${inteiro(total)} linhas` : `${inteiro(total)} linhas`;

const textoDoCampo = (v: unknown) => (typeof v === "number" ? valor(v) : String(v ?? ""));

function nomeDoCampo({ tituloA, tituloB, valor: doValor }: CampoDaNota, invertido: boolean) {
    if (doValor) return invertido ? "Valor (sinal invertido)" : "Valor";
    if (!tituloA || !tituloB || tituloA.toLowerCase() === tituloB.toLowerCase()) return tituloA ?? tituloB;
    return `${tituloA} x ${tituloB}`;
}

/** As linhas de um lado, com as colunas que a tabela mostra dele. O valor fica encostado na espinha, como lá. */
function Linhas({ lado, linhas, pagina, pedido, bases }: { lado: Lado; linhas: LinhaDaNota[] } & Pick<Props, "pagina" | "pedido" | "bases">) {
    const pedidas = (lado === "a" ? pedido.colunasA : pedido.colunasB) ?? [];
    const colunas = pagina.colunas[lado].filter((c) => pedidas.includes(c.nome));
    const comPeriodo = (bases?.[lado].length ?? 0) > 1;
    const montar = (Celula: "th" | "td", doValor: ReactNode, outras: ReactNode[]) => {
        const largura = "px-2 py-0.5 font-normal";
        const v = (
            <Celula key="valor" className={cn(largura, "whitespace-nowrap text-right", Celula === "td" && "font-semibold")}>
                {doValor}
            </Celula>
        );
        const demais = outras.map((o, i) => (
            <Celula key={i} className={cn(largura, "text-left [overflow-wrap:anywhere]")}>
                {o}
            </Celula>
        ));
        return lado === "a" ? [...demais, v] : [v, ...demais];
    };
    return (
        <table aria-label={`Linhas da ${NOMES_DOS_LADOS[lado].toLowerCase()}`} className={cn("leading-5", lado === "a" && "ml-auto")}>
            <thead className="text-[13px] text-muted-foreground">
                <tr>{montar("th", "Valor", [...colunas.map((c) => c.titulo), ...(comPeriodo ? ["Período"] : [])])}</tr>
            </thead>
            <tbody>
                {linhas.map((l) => (
                    <tr key={l.rowId}>
                        {montar("td", textoDoCampo(l.valor), [
                            ...colunas.map((c) => textoDe(c, l.valores[c.nome])),
                            ...(comPeriodo ? [l.periodo ?? l.base] : []),
                        ])}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
