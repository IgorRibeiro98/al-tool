import { Fragment, type ReactNode } from "react";
import { ListaDeAvisos } from "@/components/ListaDeAvisos";
import { Fatos, type Fato } from "@/components/razonete/Fatos";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { mensagemDoErro, useRodada, type NotasContadas } from "@/hooks/useNotas";
import { LADOS, type Lado } from "@/lib/bases";
import { erroDaRodada } from "@/lib/conciliacaoStatus";
import { ETAPAS } from "@/lib/etapas";
import { data } from "@/lib/formato";
import { emLista } from "@/lib/periodo";
import { quantasDoGrupo, SITUACOES } from "@/lib/situacao";
import { descreverBases } from "./bases";
import { gruposContados, NOMES_DOS_LADOS } from "./filtros";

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
                        <div className="min-h-9 border-b pb-3.5">
                            <ListaDeAvisos escopo="conciliacao" id={jobId} />
                        </div>
                    )}
                    {job.status === "FAILED" && (
                        <div className="border-b pb-2.5 leading-5 [overflow-wrap:anywhere]">
                            <p className="font-semibold">Não rodou</p>
                            <p className="mt-0.5 whitespace-pre-line">{erroDaRodada(job)}</p>
                        </div>
                    )}
                    <Fatos fatos={fatosDe(job, metrics?.notas ?? null)} />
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

/** A que foi excluída antes de rodar: sem fotografia, não se sabe o nome dela. */
function semNome({ bases, basesExcluidas }: JobConciliacao, lado: Lado): string[] {
    const quantas = (basesExcluidas?.[lado] ?? []).filter((id) => !bases?.[lado].some((b) => b.id === id)).length;
    return quantas > 0 ? [`${quantas} ${quantas === 1 ? "base excluída" : "bases excluídas"}`] : [];
}

function fatosDe(job: JobConciliacao, notas: NotasContadas | null): Fato[] {
    const fez = (etapa: EtapaConciliacao) => job.etapas.includes(etapa);
    const etapas = ETAPAS.filter((e) => fez(e.id)).map((e) => e.label.toLowerCase());
    const ultima = etapas.pop() ?? "";
    const porExtenso = [etapas.join(", "), ultima].filter(Boolean).join(" e ");
    const regra = (etapa: EtapaConciliacao, qual: string, id?: number | null, nome?: string | null) =>
        fez(etapa) && id ? [nome ?? `A regra de ${qual} foi excluída`] : [];

    return [
        { nome: "Etapas", ditos: porExtenso ? [porExtenso[0].toUpperCase() + porExtenso.slice(1)] : [] },
        ...LADOS.map((l) => ({ nome: NOMES_DOS_LADOS[l], ditos: [...descreverBases(job.bases?.[l] ?? []), ...semNome(job, l)] })),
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
        { nome: "Colunas com outro nome", ditos: comOutroNome(job) },
        { nome: "Grupos", ditos: notas ? contagem(notas, fez("conciliacao")) : [] },
        { nome: "Criada", ditos: [data(job.created_at)].filter(Boolean) },
    ];
}

type Troca = NonNullable<JobConciliacao["nomes"]>[number];

/**
 * A coluna da planilha de onde `coluna` sai: da `ABS` ou `Inverter` que o app criou, a original. O `titulo` é sempre o
 * da planilha, e o nome interno vem dele (`_sanitize_unique`): é o que separa a cópia de uma que já se chamava "Abs Valor".
 * O da sem título é a letra, e o nome, `col_` com o número dela.
 */
function origemDa({ coluna, titulo }: Troca): string {
    const simples = (nome: string) => nome.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const daPlanilha = (nome: string) => [nome, nome.replace(/_\d+$/, "")].some((n) => simples(n) === simples(titulo)) || /^col_\d+(_\d+)?$/.test(nome);
    return (
        ["", "abs_", "inverter_a_", "inverter_"]
            .filter((prefixo) => coluna.startsWith(prefixo))
            .map((prefixo) => coluna.slice(prefixo.length))
            .find(daPlanilha) ?? coluna
    );
}

/** "Período no lugar de Periodo, em Livro de Entradas, 02/2030". Uma coluna e a cópia dela são a mesma troca. */
function comOutroNome({ nomes = [], bases }: JobConciliacao): string[] {
    const trocas = new Map<string, { troca: Troca; frase: string }>();
    for (const troca of nomes) {
        const { lado, coluna, titulo, tituloUsada } = troca;
        const origem = origemDa(troca);
        const frase = `${lado}: ${tituloUsada} no lugar de ${titulo}`;
        const chave = JSON.stringify([frase, origem]);
        if (!trocas.has(chave) || coluna === origem) trocas.set(chave, { troca, frase });
    }
    const todas = [...trocas.values()];
    return todas.map(({ troca: { lado, coluna, titulo, usada, tituloUsada }, frase }) => {
        // Títulos repetidos na planilha: só o nome no banco diz qual é qual.
        const repetida = todas.filter((t) => t.frase === frase).length > 1;
        const qual = (nome: string, interno: string) => (repetida ? `${nome} (${interno})` : nome);
        const onde = emLista(descreverBases(bases?.[lado] ?? []));
        return `${qual(tituloUsada, usada)} no lugar de ${qual(titulo, coluna)}${onde && `, em ${onde}`}`;
    });
}

/** "77 com contábil maior, 1.585 conciliadas", na ordem das situações; sem comparação, os grupos de cada base. */
function contagem({ grupo, grupos }: NotasContadas, comparou: boolean): ReactNode[] {
    if (comparou) {
        const situacoes = [...SITUACOES.map(({ id }) => id), null];
        const emOrdem = situacoes.flatMap((s) => grupos.filter((g) => g.situacao === s));
        return [emOrdem.length > 0 ? emLinha(emOrdem.map((g) => quantasDoGrupo(g.grupo, g.notas))) : "Nenhuma nota"];
    }
    const lados = LADOS.filter((l) => Object.keys(grupo[l]).length > 0);
    return lados.map((l) => (
        <>
            {lados.length > 1 && `${NOMES_DOS_LADOS[l]}: `}
            {emLinha(gruposContados(grupo[l]))}
        </>
    ));
}

/** Separados por vírgula, e o número nunca numa linha com a palavra dele na outra. */
const emLinha = (ditos: string[]) =>
    ditos.map((dito, i) => (
        <Fragment key={i}>
            {i > 0 && " "}
            <span className="inline-block">
                {dito}
                {i < ditos.length - 1 && ","}
            </span>
        </Fragment>
    ));
