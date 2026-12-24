import { shouldPollJob } from "@/lib/conciliacaoStatus";
import { data, dataEHora, inteiro } from "@/lib/formato";
import { rotuloPeriodo } from "@/lib/periodo";
import { pendentes, totalDeNotas } from "@/lib/situacao";
import { LADOS } from "../resultado/filtros";

export const tituloDe = (job: JobConciliacao) => job.nome || `Conciliação ${job.id}`;

/** Fora da linha, onde a data não está à vista: "Fornecedores, criada em 24/12/2026", se outra na tela tem o mesmo nome. */
export const nomeUnico = (job: JobConciliacao, criada?: string) => (criada ? `${tituloDe(job)}, criada em ${criada}` : tituloDe(job));

/** O `id` do nome na linha: quem o descreve e quem põe o foco nele apontam para cá. */
export const idDoNome = (id: number) => `rodada-${id}`;

const linhasContadas = (job: JobConciliacao) =>
    job.status === "DONE" && job.resumo ? job.resumo.linhas.a + job.resumo.linhas.b : null;

/** A rodada terminou, e o resultado dela foi apagado depois: a contagem fica zerada. */
export const perdeuResultado = (job: JobConciliacao) => linhasContadas(job) === 0;

/** Nulo sem resultado, ou enquanto o app ainda não o contou. */
export const contagemDe = (job: JobConciliacao) => (linhasContadas(job) ? job.resumo! : null);

/** Sem comparar as bases, o que a rodada marcou em cada uma (`domain/constants.py`). */
const MARCADAS = {
    a: { grupo: "Conciliado_Estorno", nome: "estornada" },
    b: { grupo: "NF Cancelada", nome: "cancelada" },
} as const;

/** "215 pendentes" "de 1.116 notas"; sem comparar as bases, uma frase para cada: "32 linhas estornadas" "de 1.034". */
export function frasesDoResultado(job: JobConciliacao): Array<{ quantas: string; oQue: string; de: string }> {
    const contagem = contagemDe(job);
    if (!contagem) return [];
    if (job.etapas.includes("conciliacao")) {
        const n = pendentes(contagem.situacao);
        const total = totalDeNotas(contagem.situacao);
        return [
            {
                quantas: inteiro(n),
                oQue: n === 1 ? "pendente" : "pendentes",
                de: `de ${inteiro(total)} ${total === 1 ? "nota" : "notas"}`,
            },
        ];
    }
    return LADOS.filter((l) => contagem.linhas[l] > 0).map((l) => {
        const { grupo, nome } = MARCADAS[l];
        const n = contagem.grupo[l][grupo] ?? 0;
        return {
            quantas: n === 0 ? "Nenhuma" : inteiro(n),
            oQue: n > 1 ? `linhas ${nome}s` : `linha ${nome}`,
            de: `de ${inteiro(contagem.linhas[l])}`,
        };
    });
}

/** O que é dito em voz alta quando a rodada acaba. */
export function fimDaRodada(job: JobConciliacao): string {
    if (job.status === "FAILED") return `${tituloDe(job)} não rodou`;
    const frases = frasesDoResultado(job).map((f) => `${f.quantas} ${f.oQue} ${f.de}`);
    return [`${tituloDe(job)} terminou`, ...frases].join(", ");
}

/** Para distinguir as de mesmo nome, quando cada uma foi criada; com a hora, se foi no mesmo dia de outra. */
export function criacaoDasRepetidas(jobs: JobConciliacao[]): Map<number, string> {
    const porNome = new Map<string, JobConciliacao[]>();
    for (const job of jobs) porNome.set(tituloDe(job), [...(porNome.get(tituloDe(job)) ?? []), job]);
    const criadas = new Map<number, string>();
    for (const iguais of porNome.values()) {
        if (iguais.length < 2) continue;
        const dias = iguais.map((j) => data(j.created_at));
        iguais.forEach((job, i) => {
            const sozinhaNoDia = dias.filter((d) => d === dias[i]).length === 1;
            const quando = sozinhaNoDia ? dias[i] : dataEHora(job.created_at);
            if (quando) criadas.set(job.id, quando);
        });
    }
    return criadas;
}

const uma = (n: number) => (n === 1 ? "uma" : inteiro(n));
const conciliacoes = (n: number) => (n === 1 ? "Uma conciliação" : `${inteiro(n)} conciliações`);

/** O que está rodando ou na fila; se nada, a primeira pendência; se nada, nada. */
export function apoioDaLista(jobs: JobConciliacao[], pendencias: Pendencia[]): string | undefined {
    const ativas = jobs.filter(shouldPollJob);
    const rodando = ativas.filter((j) => j.status === "RUNNING").length;
    const naFila = ativas.length - rodando;
    if (rodando) return `${conciliacoes(rodando)} rodando${naFila ? ` e ${uma(naFila)} na fila` : ""}.`;
    if (naFila) return `${conciliacoes(naFila)} na fila.`;

    if (pendencias.length === 0) return undefined;
    const [{ periodo, a, b }] = pendencias;
    const mes = rotuloPeriodo(periodo);
    if (a.length && b.length) return `As bases de ${mes} ainda não foram conciliadas.`;
    const [bases, uma_, varias, par] = a.length ? [a, "contábil", "contábeis", "fiscal"] : [b, "fiscal", "fiscais", "contábil"];
    return bases.length === 1
        ? `A base ${uma_} de ${mes} ainda não tem par ${par}.`
        : `As bases ${varias} de ${mes} ainda não têm par ${par}.`;
}
