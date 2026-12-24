import type { ReactNode } from "react";
import { ListaDeAvisos } from "@/components/ListaDeAvisos";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { mensagemDoErro, useRodada, type NotasContadas } from "@/hooks/useNotas";
import { ETAPAS } from "@/lib/etapas";
import { data } from "@/lib/formato";
import { quantasNotas, SITUACOES } from "@/lib/situacao";
import { descreverBases } from "./bases";
import { gruposContados, LADOS, NOMES_DOS_LADOS } from "./filtros";

/** O que a rodada usou e o que ela achou. */
export function PainelRodada({ jobId, aberto, aoFechar }: { jobId: number; aberto: boolean; aoFechar: () => void }) {
    const rodada = useRodada(jobId, aberto);
    const { job, metrics } = rodada.data ?? {};
    return (
        <PainelLateral titulo="Detalhes da rodada" aberto={aberto} aoFechar={aoFechar}>
            {job ? (
                <>
                    {/* Rodada que não terminou não olhou os dados: sem aviso não quer dizer sem problema. */}
                    {job.status === "DONE" && (
                        <div className={`min-h-9 border-b pb-3.5 ${AVISOS_NO_PAINEL}`}>
                            <ListaDeAvisos escopo="conciliacao" id={jobId} />
                        </div>
                    )}
                    <dl>
                        {fatosDe(job, metrics?.notas ?? null).map(({ nome, ditos }) => (
                            <div key={nome} className="border-b py-2.5 leading-5 last:border-0 [overflow-wrap:anywhere]">
                                <dt className="text-[13px] text-muted-foreground">{nome}</dt>
                                {ditos.map((dito, i) => (
                                    <dd key={i}>{dito}</dd>
                                ))}
                            </div>
                        ))}
                    </dl>
                </>
            ) : (
                <p role={rodada.isError ? "alert" : "status"}>
                    {rodada.isError
                        ? `Não foi possível abrir os detalhes. ${mensagemDoErro(rodada.error) ?? "Feche e tente de novo."}`
                        : "Abrindo os detalhes"}
                </p>
            )}
        </PainelLateral>
    );
}

/** A lista é a mesma das telas de antes do redesign. Aqui ela segue o painel: sem monoespaçada, e botão fácil de acertar. */
const AVISOS_NO_PAINEL =
    "[&_button]:min-h-7 [&_button]:text-[13px] [&_td]:font-sans [&_p.text-destructive]:text-foreground [&_svg.text-destructive]:text-marca-erro";

/** Só o que a rodada usou: linha vazia não entra. */
function fatosDe(job: JobConciliacao, notas: NotasContadas | null) {
    const fez = (etapa: EtapaConciliacao) => job.etapas.includes(etapa);
    const etapas = ETAPAS.filter((e) => fez(e.id)).map((e) => e.label.toLowerCase());
    const ultima = etapas.pop() ?? "";
    const porExtenso = [etapas.join(", "), ultima].filter(Boolean).join(" e ");
    const regra = (etapa: EtapaConciliacao, qual: string, id?: number | null, nome?: string | null) =>
        fez(etapa) && id ? [nome ?? `A regra de ${qual} foi excluída`] : [];

    const fatos: Array<{ nome: string; ditos: ReactNode[] }> = [
        { nome: "Etapas", ditos: porExtenso ? [porExtenso[0].toUpperCase() + porExtenso.slice(1)] : [] },
        ...LADOS.map((l) => ({ nome: NOMES_DOS_LADOS[l], ditos: descreverBases(job.bases?.[l] ?? []) })),
        {
            nome: "Regras",
            ditos: [
                ...regra("conciliacao", "conciliação", job.config_conciliacao_id, job.config_conciliacao_nome),
                ...regra("estorno", "estorno", job.config_estorno_id, job.config_estorno_nome),
                ...regra("cancelamento", "cancelamento", job.config_cancelamento_id, job.config_cancelamento_nome),
            ],
        },
        {
            nome: "Mapeamento",
            ditos: fez("conciliacao") && job.config_mapeamento_id ? [job.config_mapeamento_nome ?? "O mapeamento foi excluído"] : [],
        },
        { nome: "Grupos", ditos: notas ? contagem(notas, fez("conciliacao")) : [] },
        { nome: "Criada", ditos: [data(job.created_at)].filter(Boolean) },
    ];
    return fatos.filter(({ ditos }) => ditos.length > 0);
}

/** "143 com diferença, 1.655 conciliadas"; sem comparação, os grupos de cada base. */
function contagem({ situacao, grupo }: NotasContadas, comparou: boolean): string[] {
    if (comparou) {
        const existem = SITUACOES.filter(({ id }) => situacao[id] > 0);
        return [existem.map(({ id }) => quantasNotas(id, situacao[id])).join(", ") || "Nenhuma nota"];
    }
    const lados = LADOS.filter((l) => Object.keys(grupo[l]).length > 0);
    return lados.map((l) => {
        const grupos = gruposContados(grupo[l]);
        return lados.length > 1 ? `${NOMES_DOS_LADOS[l]}: ${grupos}` : grupos;
    });
}
