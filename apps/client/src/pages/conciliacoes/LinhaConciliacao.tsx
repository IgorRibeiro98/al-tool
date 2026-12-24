import { Download, Info, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { ELO, NOME } from "@/components/razonete/estilo";
import { MenuAcoes, type ItemMenu } from "@/components/razonete/MenuAcoes";
import { RazoneteLinha } from "@/components/razonete/Razonete";
import { BarraProporcional } from "@/components/razonete/Situacao";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { useStatusDaExportacao } from "@/hooks/useExportacao";
import type { Lado } from "@/lib/bases";
import { erroDaRodada, etapaDaRodada, isExportStatusActive, shouldPollJob } from "@/lib/conciliacaoStatus";
import { usaBaseContabil, usaBaseFiscal } from "@/lib/etapas";
import { cn } from "@/lib/utils";
import { enderecoDaRegra } from "../regras/tipos";
import { DE_CONCILIACOES } from "../regras/volta";
import { LadoDaConta } from "./LadoDaConta";
import type { Acao } from "./Paineis";
import { contagemDe, frasesDoResultado, idDoNome, nomeUnico, perdeuResultado, tituloDe } from "./textos";

type LinhaConciliacaoProps = {
    job: JobConciliacao;
    /** Quando foi criada, "24/12/2026", se outra na tela tem o mesmo nome. */
    criada?: string;
    /** Exportar foi aberto para ela, e um ZIP pode ter sido pedido. */
    exportando: boolean;
    aoAbrir: (acao: Acao) => void;
};

/** Uma conciliação: a contábil, a rodada na espinha e a fiscal. */
export function LinhaConciliacao({ job, criada, exportando, aoAbrir }: LinhaConciliacaoProps) {
    const titulo = tituloDe(job);
    const id = idDoNome(job.id);
    return (
        <RazoneteLinha
            className="[&>*]:py-3.5"
            esquerda={<LadoDaRodada job={job} lado="a" />}
            direita={
                <div className="text-right">
                    <LadoDaRodada job={job} lado="b" />
                </div>
            }
            centro={
                <>
                    <div className="flex items-start gap-2">
                        <h2 className={cn(NOME, "min-w-0 flex-1")}>
                            <Link
                                id={id}
                                to={`/conciliacoes/${job.id}`}
                                title={titulo}
                                aria-describedby={criada && `${id}-criada`}
                                className={cn(ELO, "-my-1 block w-fit max-w-full py-1")}
                                {...FOCO_DA_LISTA}
                            >
                                <span className="line-clamp-3">{titulo}</span>
                            </Link>
                        </h2>
                        <div className="-my-1.5 -mr-2 shrink-0">
                            <Menu job={job} nome={nomeUnico(job, criada)} aoAbrir={aoAbrir} />
                        </div>
                    </div>
                    {criada && (
                        <p id={`${id}-criada`} className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                            Criada em {criada}
                        </p>
                    )}
                    <Andamento job={job} aoAbrir={aoAbrir} />
                    {(exportando || isExportStatusActive(job.export_status)) && <ZipEmCurso id={job.id} />}
                </>
            }
        />
    );
}

function LadoDaRodada({ job, lado }: { job: JobConciliacao; lado: Lado }) {
    const bases = job.bases?.[lado] ?? [];
    if (bases.length > 0) return <LadoDaConta bases={bases} linhas={contagemDe(job)?.linhas[lado]} juntas />;
    const usada = lado === "a" ? usaBaseContabil(job.etapas) : usaBaseFiscal(job.etapas);
    return <p className="leading-5 text-muted-foreground">{usada ? "Base não encontrada" : "Não usada nesta rodada"}</p>;
}

/** O mesmo que a tela do resultado permite em cada estado. */
function Menu({ job, nome, aoAbrir }: { job: JobConciliacao; nome: string; aoAbrir: (acao: Acao) => void }) {
    const navegar = useNavigate();
    const itens: ItemMenu[] = [{ rotulo: "Detalhes da rodada", icone: Info, aoEscolher: () => aoAbrir("rodada") }];
    if (!shouldPollJob(job)) {
        itens.push({ rotulo: "Rodar de novo", icone: RefreshCw, aoEscolher: () => navegar(`/conciliacoes/new?de=${job.id}`) });
        if (job.status === "DONE" && !perdeuResultado(job)) {
            itens.push({ rotulo: "Exportar", icone: Download, aoEscolher: () => aoAbrir("exportar") });
        }
        itens.push("separador", {
            rotulo: "Excluir conciliação",
            icone: Trash2,
            destrutivo: true,
            aoEscolher: () => aoAbrir("excluir"),
        });
    }
    return <MenuAcoes rotulo={`Mais ações de ${nome}`} itens={itens} />;
}

/** Em que pé ela está: na fila, rodando, sem rodar ou com o resultado. */
function Andamento({ job, aoAbrir }: Pick<LinhaConciliacaoProps, "job" | "aoAbrir">): ReactNode {
    switch (job.status) {
        case "PENDING":
            return <p className="mt-0.5 leading-5 text-muted-foreground">{etapaDaRodada(job)}</p>;
        case "RUNNING":
            return (
                <>
                    <div className="mb-[7px] mt-2.5">
                        <BarraEmCurso />
                    </div>
                    <p className="leading-5">{etapaDaRodada(job)}</p>
                </>
            );
        case "FAILED":
            return (
                <>
                    <p className="mt-1.5 flex items-center gap-1.5 font-semibold leading-5">
                        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-marca-erro" />
                        Não rodou
                    </p>
                    <p className="mt-0.5 line-clamp-3 whitespace-pre-line leading-5 [overflow-wrap:anywhere]">{erroDaRodada(job)}</p>
                    {job.config_conciliacao_id && (
                        <Link
                            to={enderecoDaRegra("conciliacao", job.config_conciliacao_id)}
                            state={DE_CONCILIACOES}
                            className={cn(ELO, "mt-1 inline-flex min-h-7 items-center")}
                        >
                            Corrigir as regras
                        </Link>
                    )}
                </>
            );
        default:
            return <Resultado job={job} aoAbrir={aoAbrir} />;
    }
}

function Resultado({ job, aoAbrir }: Pick<LinhaConciliacaoProps, "job" | "aoAbrir">) {
    const contagem = contagemDe(job);
    const comparou = job.etapas.includes("conciliacao");
    const avisos = job.avisos ?? 0;
    return (
        <>
            {contagem && comparou && (
                <div className="mb-[7px] mt-[9px]">
                    <BarraProporcional contagem={contagem.situacao} />
                </div>
            )}
            <div className={cn("flex flex-wrap items-center gap-x-4 leading-5", !comparou && "mt-0.5")}>
                <div className="flex-auto">
                    {perdeuResultado(job) && <p className="mt-0.5 text-muted-foreground">O resultado desta conciliação não existe mais</p>}
                    {frasesDoResultado(job).map(({ quantas, oQue, de }) => (
                        <p key={oQue}>
                            {/* Cada pedaço muda de linha inteiro, e só se divide quando não cabe nem sozinho. */}
                            <span className="inline-block">
                                <span className={cn(comparou && "font-semibold")}>{quantas}</span> {oQue}
                            </span>{" "}
                            <span className="inline-block text-muted-foreground">{de}</span>
                        </p>
                    ))}
                </div>
                {avisos > 0 && (
                    <button
                        type="button"
                        aria-describedby={idDoNome(job.id)}
                        onClick={() => aoAbrir("rodada")}
                        className={cn(ELO, "-my-1 inline-flex min-h-7 shrink-0 items-center gap-1.5")}
                    >
                        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-marca-aviso" />
                        {avisos === 1 ? "1 aviso" : `${avisos} avisos`}
                    </button>
                )}
            </div>
        </>
    );
}

/** Quem diz é a consulta da exportação: a lista pode continuar dando como em curso uma que já acabou. */
function ZipEmCurso({ id }: { id: number }) {
    const { data } = useStatusDaExportacao(id, true);
    if (!isExportStatusActive(data?.export_status)) return null;
    return <p className="mt-0.5 leading-5 text-muted-foreground">Gerando o ZIP</p>;
}
