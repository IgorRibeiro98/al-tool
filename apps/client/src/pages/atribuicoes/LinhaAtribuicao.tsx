import { ArrowLeft, ArrowRight, Download, FolderOpen, Trash2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { ELO, NOME } from "@/components/razonete/estilo";
import { MenuAcoes, type ItemMenu } from "@/components/razonete/MenuAcoes";
import { RazoneteLinha } from "@/components/razonete/Razonete";
import { Button } from "@/components/ui/button";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { BASE_DO_LADO, ladoDaBase, outroLado, type Lado } from "@/lib/bases";
import { isExportStatusActive, NA_FILA } from "@/lib/conciliacaoStatus";
import { cn } from "@/lib/utils";
import { isRunActive, type AtribuicaoRun, type BaseDaAtribuicao } from "@/services/atribuicaoService";
import { LadoDaConta } from "../conciliacoes/LadoDaConta";
import { focarNome, fraseDoResultado, idDoNome, ladoDoDestino, sentidoDe, tituloDe, type Nome } from "./textos";
import type { useBaixarXlsx } from "./useBaixarXlsx";
import type { useIniciar } from "./useIniciar";

export type Acoes = {
    inicio: ReturnType<typeof useIniciar>;
    xlsx: ReturnType<typeof useBaixarXlsx>;
    aoVerAvisos: (run: AtribuicaoRun) => void;
    aoExcluir: (run: AtribuicaoRun, nome: string) => void;
    /** O foco entrou na linha. */
    aoFocar: (id: number) => void;
};

type LinhaAtribuicaoProps = { run: AtribuicaoRun; nome: Nome; acoes: Acoes };

/** Uma cópia: a contábil, o que foi copiado, com a seta para quem recebe, e a fiscal. */
export function LinhaAtribuicao({ run, nome, acoes }: LinhaAtribuicaoProps) {
    const titulo = tituloDe(run);
    const id = idDoNome(run.id);
    const destino = ladoDoDestino(run);
    const sentido = sentidoDe(run);
    const Seta = destino === "a" ? ArrowLeft : ArrowRight;
    const lado = (l: Lado) => (
        <LadoDaCopia
            base={l === (destino ?? "a") ? run.base_destino : run.base_origem}
            recebeu={l === destino && run.status === "DONE" && !!run.update_original_base}
        />
    );
    const nomeDado = run.nome && run.nome !== titulo ? run.nome : null;
    return (
        <RazoneteLinha
            onFocus={() => acoes.aoFocar(run.id)}
            // Quem chega pelo teclado não fica embaixo do cabeçalho da conta, que é preso no alto.
            className="[&>*]:py-3.5 [&_a]:scroll-mt-14 [&_button]:scroll-mt-14"
            esquerda={lado("a")}
            direita={<div className="text-right">{lado("b")}</div>}
            centro={
                <>
                    <div className="flex items-start gap-2.5">
                        {sentido && <Seta aria-hidden="true" strokeWidth={1.75} className="mt-0.5 size-4 shrink-0" />}
                        <h2 className={cn(NOME, "min-w-0 flex-1")}>
                            <Link
                                id={id}
                                to={`/atribuicoes/${run.id}`}
                                title={titulo}
                                aria-describedby={[sentido && `${id}-sentido`, nomeDado && `${id}-nome`, nome.criada && `${id}-criada`]
                                    .filter(Boolean)
                                    .join(" ")}
                                className={cn(ELO, "-my-1 block w-fit max-w-full py-1")}
                                {...FOCO_DA_LISTA}
                            >
                                <span className="line-clamp-3">{titulo}</span>
                            </Link>
                        </h2>
                        {sentido && (
                            <span id={`${id}-sentido`} className="sr-only">
                                {sentido}
                            </span>
                        )}
                        <div className="-my-1.5 -mr-2 shrink-0">
                            <Menu run={run} nome={nome.unico} acoes={acoes} />
                        </div>
                    </div>
                    {nomeDado && (
                        <p id={`${id}-nome`} title={nomeDado} className="mt-0.5 line-clamp-3 leading-5 [overflow-wrap:anywhere]">
                            {nomeDado}
                        </p>
                    )}
                    {nome.criada && (
                        <p id={`${id}-criada`} className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                            Criada em {nome.criada}
                        </p>
                    )}
                    <Andamento run={run} nome={nome.unico} acoes={acoes} />
                    <Xlsx run={run} nome={nome.unico} xlsx={acoes.xlsx} />
                </>
            }
        />
    );
}

function LadoDaCopia({ base, recebeu }: { base?: BaseDaAtribuicao | null; recebeu: boolean }) {
    if (!base) return <p className="leading-5 text-muted-foreground">Base excluída</p>;
    return (
        <>
            <LadoDaConta bases={[base]} />
            {base.excluida && <p className="leading-5 text-muted-foreground">Base excluída</p>}
            {!base.excluida && base.relida && recebeu && (
                <p className="leading-5 text-muted-foreground">Lida de novo depois: a cópia não está mais nela</p>
            )}
        </>
    );
}

const gerandoXlsx = (run: AtribuicaoRun, xlsx: Acoes["xlsx"]) =>
    xlsx.andamento(run.id) ?? (isExportStatusActive(run.export_status) ? "Gerando o XLSX" : undefined);

function Menu({ run, nome, acoes }: { run: AtribuicaoRun; nome: string; acoes: Acoes }) {
    const navegar = useNavigate();
    const itens: ItemMenu[] = [{ rotulo: "Abrir", icone: FolderOpen, aoEscolher: () => navegar(`/atribuicoes/${run.id}`) }];
    if (run.status === "DONE") {
        itens.push({
            rotulo: "Baixar XLSX",
            icone: Download,
            aoEscolher: () => void acoes.xlsx.baixar(run.id, nome),
            motivo: gerandoXlsx(run, acoes.xlsx) && "Já está sendo gerado",
        });
    }
    itens.push("separador", {
        rotulo: "Excluir atribuição",
        icone: Trash2,
        destrutivo: true,
        aoEscolher: () => acoes.aoExcluir(run, nome),
        motivo: isRunActive(run.status) ? "Espere a cópia terminar" : undefined,
    });
    return <MenuAcoes rotulo={`Mais ações de ${nome}`} itens={itens} />;
}

/** Em que pé ela está: por iniciar, na fila, rodando, sem rodar ou com o resultado. */
function Andamento({ run, nome, acoes }: { run: AtribuicaoRun; nome: string; acoes: Acoes }): ReactNode {
    switch (run.status) {
        case "CREATED":
            return (
                <Iniciar run={run} nome={nome} inicio={acoes.inicio} verbo="Iniciar">
                    <p className="leading-5 text-muted-foreground">Ainda não rodou</p>
                </Iniciar>
            );
        case "PENDING":
            return <p className="mt-0.5 leading-5 text-muted-foreground">{NA_FILA}</p>;
        case "RUNNING":
            return (
                <>
                    <div className="mb-[7px] mt-2.5">
                        <BarraEmCurso />
                    </div>
                    <p className="leading-5">{etapaDe(run)}</p>
                </>
            );
        case "FAILED":
            return (
                <Iniciar run={run} nome={nome} inicio={acoes.inicio} verbo="Iniciar de novo" motivo={run.erro || "A cópia parou sem dizer o motivo."} original={run.erro_original}>
                    <p className="mt-1 flex items-center gap-1.5 font-semibold leading-5">
                        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-marca-erro" />
                        Não rodou
                    </p>
                </Iniciar>
            );
        default:
            return <Resultado run={run} aoVerAvisos={() => acoes.aoVerAvisos(run)} />;
    }
}

function etapaDe(run: AtribuicaoRun) {
    const destino = ladoDoDestino(run);
    if (run.pipeline_stage === "casando") return "Procurando o par de cada linha";
    if (run.pipeline_stage === "gravando") return `Gravando na ${destino ? BASE_DO_LADO[destino] : "base de destino"}`;
    return "Preparando as bases";
}

/** A que falta para ela rodar, se alguma falta: "A base fiscal". */
function baseQueFalta(run: AtribuicaoRun): string | null {
    const destino = ladoDoDestino(run);
    const semOrigem = !run.base_origem || run.base_origem.excluida;
    const semDestino = !run.base_destino || run.base_destino.excluida;
    if (!semOrigem && !semDestino) return null;
    if ((semOrigem && semDestino) || !destino) return "As bases foram excluídas";
    const origem = run.base_origem ? ladoDaBase(run.base_origem) : outroLado(destino);
    return `A ${BASE_DO_LADO[semOrigem ? origem : destino]} foi excluída`;
}

type IniciarProps = {
    run: AtribuicaoRun;
    nome: string;
    inicio: Acoes["inicio"];
    verbo: string;
    /** Por que ela falhou. Com uma base excluída, não interessa mais: corrigir não adianta. */
    motivo?: string;
    /** O mesmo, como o banco de dados disse. */
    original?: string | null;
    /** Em que pé ela está. */
    children: ReactNode;
};

function Iniciar({ run, nome, inicio, verbo, motivo, original, children }: IniciarProps) {
    const falta = baseQueFalta(run);
    const falha = inicio.falha(run.id);
    const iniciando = inicio.iniciando(run.id);
    if (falta) {
        return (
            <div className="mt-0.5">
                {children}
                <p className="mt-0.5 leading-5">{falta}, e esta cópia não pode mais rodar.</p>
                <Link to="/atribuicoes/new" className={cn(ELO, "inline-flex min-h-7 items-center")}>
                    Nova atribuição
                </Link>
            </div>
        );
    }
    return (
        <>
            <div className={cn("mt-0.5 flex flex-wrap justify-between gap-x-4 gap-y-2", motivo ? "items-end" : "items-center")}>
                {/* Com o texto ampliado, o botão desce em vez de espremer a frase. */}
                <div className="min-w-0 flex-1 basis-40">
                    {children}
                    {motivo && <p className="mt-0.5 whitespace-pre-line leading-5 [overflow-wrap:anywhere]">{motivo}</p>}
                    {original && (
                        <details className="text-[13px] leading-5">
                            <summary className="w-fit cursor-pointer py-1">Detalhe técnico</summary>
                            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{original}</p>
                        </details>
                    )}
                </div>
                <Button
                    variant="outline"
                    className="h-8 shrink-0 px-3"
                    aria-label={`${verbo} ${nome}`}
                    aria-disabled={iniciando}
                    onClick={(e) => void inicio.iniciar(run.id, e.currentTarget)}
                >
                    {verbo}
                </Button>
            </div>
            {falha && (
                <p role="alert" className="mt-1.5 leading-5 [overflow-wrap:anywhere]">
                    {falha}
                </p>
            )}
        </>
    );
}

function Resultado({ run, aoVerAvisos }: { run: AtribuicaoRun; aoVerAvisos: () => void }) {
    const frase = fraseDoResultado(run);
    const avisos = run.avisos ?? 0;
    if (!frase && avisos === 0) return null;
    return (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-4 leading-5">
            {frase && <p className="flex-auto text-muted-foreground">{frase}</p>}
            {avisos > 0 && (
                <button
                    type="button"
                    aria-describedby={idDoNome(run.id)}
                    onClick={aoVerAvisos}
                    className={cn(ELO, "-my-1 inline-flex min-h-7 shrink-0 items-center gap-1.5")}
                >
                    <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-marca-aviso" />
                    {avisos === 1 ? "1 aviso" : `${avisos} avisos`}
                </button>
            )}
        </div>
    );
}

function Xlsx({ run, nome, xlsx }: { run: AtribuicaoRun; nome: string; xlsx: Acoes["xlsx"] }) {
    const andamento = gerandoXlsx(run, xlsx);
    if (andamento) {
        return (
            <p role="status" className="mt-0.5 leading-5 text-muted-foreground">
                {andamento}
            </p>
        );
    }
    const falha = xlsx.falha(run.id);
    if (!falha) return null;
    return (
        <div className="mt-1.5 leading-5">
            <p role="alert" className="[overflow-wrap:anywhere]">
                {falha}
            </p>
            <button
                type="button"
                aria-describedby={idDoNome(run.id)}
                onClick={() => {
                    focarNome(run.id); // o botão vai sumir
                    void xlsx.baixar(run.id, nome);
                }}
                className={cn(ELO, "min-h-7")}
            >
                Tentar de novo
            </button>
        </div>
    );
}
