import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, retry } from "@/hooks/useNotas";
import { createDerivedColumn, deleteDerivedColumnJob, getDerivedColumnJobs } from "@/services/baseService";
import { usePedidos, type Recado } from "./usePedidos";
import { atualizarBase, colunasDaPlanilha } from "./usePlanilha";

export type Operacao = "ABS" | "INVERTER";
const COPIA = { ABS: "cópia sem sinal", INVERTER: "cópia com sinal trocado" } as const;

type Copia = { coluna: string; op: Operacao };
/** Sem `destino`, a base é grande e o servidor ainda está copiando. */
type Resposta = { destino?: string; jaExistia?: boolean };
type Job = {
    id: number;
    source_column: string;
    target_column?: string | null;
    operation: Operacao;
    status: JobStatus;
    ja_existia?: number | null;
    erro?: string | null;
    created_at: string;
};
type Situacao = Copia &
    Resposta & { estado: "criando" | "falhou" | "pronta"; motivo: string; job?: Job; aoDispensar?: () => void };

const INTERVALO_MS = 1500;
const copiando = (job: Job) => job.status === "PENDING" || job.status === "RUNNING";
const chaveDe = ({ coluna, op }: Copia) => `${op} ${coluna}`;

/** `aoTerminar`: a coluna já está na base, e a frase diz se é nova ou se já estava. */
export function useCopias(base: Base, aoTerminar: (coluna: string, frase: string) => void) {
    const cache = useQueryClient();
    const chaveDosJobs = [...basesQueryKey, base.id, "copias"];
    const { data: jobs = [] } = useQuery<Job[]>({
        queryKey: chaveDosJobs,
        queryFn: async () => (await getDerivedColumnJobs(base.id)).data.jobs,
        refetchInterval: ({ state }) => (state.data?.some(copiando) ? INTERVALO_MS : false),
        retry,
    });
    /** O servidor guarda as falhas: a dispensada sai de lá, junto com as mais velhas da mesma cópia. */
    const apagar = async ({ id, source_column, operation }: Job) => {
        await cache.cancelQueries({ queryKey: chaveDosJobs });
        const mesma = (job: Job) => job.source_column === source_column && job.operation === operation && job.id <= id;
        cache.setQueryData<Job[]>(chaveDosJobs, (todos) => todos?.filter((job) => !mesma(job)));
        await deleteDerivedColumnJob(base.id, id).catch((erro) => console.error("Apagar o aviso da cópia falhou", erro));
        await cache.invalidateQueries({ queryKey: chaveDosJobs });
    };
    const { pedidos, pedir, emCurso, esquecer } = usePedidos<Copia, Resposta>(base.id, "copia", {
        fazer: async ({ coluna, op }) => {
            const { data } = await createDerivedColumn(base.id, coluna, op);
            if (data.background) {
                await cache.invalidateQueries({ queryKey: chaveDosJobs });
                return {};
            }
            await atualizarBase(cache, base.id);
            return { destino: data.column, jaExistia: data.jaExistia };
        },
    });
    /** O que dizer das que já estavam na base. */
    const [existentes, setExistentes] = useState<Record<string, string | undefined>>({});

    /** Por coluna e operação, o que vale agora. */
    const situacoes = new Map<string, Situacao>();
    for (const job of [...jobs].sort((x, y) => x.id - y.id)) {
        const copia = { coluna: job.source_column, op: job.operation };
        const motivo = job.erro ? `: ${job.erro}` : ".";
        // Ler o arquivo de novo refaz as colunas: o que falhou antes disso é passado.
        const velha = job.created_at < (base.ingest_job?.updated_at ?? "");
        const estado = copiando(job) ? "criando" : job.status === "DONE" || velha ? "pronta" : "falhou";
        const feita = { destino: job.target_column ?? undefined, jaExistia: job.ja_existia === 1 };
        situacoes.set(chaveDe(copia), { ...copia, ...feita, estado, motivo, job, aoDispensar: () => void apagar(job) });
    }
    // O último pedido de cada uma vale mais que os trabalhos do servidor, a não ser que ele tenha virado um deles.
    const ultimos = new Map(pedidos.map((p) => [chaveDe(p.pedido), p]));
    for (const { id, estado, pedido, resposta, erro } of ultimos.values()) {
        const chave = chaveDe(pedido);
        if (estado === "pending") situacoes.set(chave, { ...pedido, estado: "criando", motivo: "" });
        else if (estado === "error") {
            const motivo = explicarFalha("", erro);
            situacoes.set(chave, { ...pedido, estado: "falhou", motivo, aoDispensar: () => esquecer(id) });
        } else if (resposta?.destino) situacoes.set(chave, { ...pedido, ...resposta, estado: "pronta", motivo: "" });
    }

    const terminou = async ({ coluna, op, destino, jaExistia, job }: Situacao) => {
        if (!destino) return;
        // O pedido só termina com a tela atualizada. O trabalho do servidor, não.
        if (job) await atualizarBase(cache, base.id);
        const titulo = colunasDaPlanilha(cache, base.id).find((c) => c.sqlite_name === destino)?.excel_name || destino;
        const jaExiste = jaExistia && `A ${COPIA[op]} já existe: ${titulo}.`;
        if (jaExiste) setExistentes((outras) => ({ ...outras, [chaveDe({ coluna, op })]: jaExiste }));
        aoTerminar(destino, jaExiste || `Coluna ${titulo} criada.`);
    };
    const criandoAntes = useRef<string[]>([]);
    useEffect(() => {
        const acabaram = criandoAntes.current.map((chave) => situacoes.get(chave)).filter((s) => s?.estado === "pronta");
        criandoAntes.current = [...situacoes].filter(([, s]) => s.estado === "criando").map(([chave]) => chave);
        acabaram.forEach((s) => void terminou(s!));
    });

    const recados = [...situacoes].flatMap(([chave, { coluna, op, estado, motivo, aoDispensar }]): Recado[] => {
        const jaExiste = existentes[chave];
        if (estado === "criando") return [{ chave, coluna, tipo: "andamento", texto: `Criando a ${COPIA[op]}` }];
        if (estado === "falhou") return [{ chave, coluna, tipo: "falha", texto: `A ${COPIA[op]} não foi criada${motivo}`, aoDispensar }];
        if (!jaExiste) return [];
        return [{ chave, coluna, tipo: "aviso", texto: jaExiste, aoDispensar: () => setExistentes((outras) => ({ ...outras, [chave]: undefined })) }];
    });

    return {
        recados,
        criando: (coluna: string, op: Operacao) => situacoes.get(chaveDe({ coluna, op }))?.estado === "criando",
        copiar: (coluna: string, op: Operacao) => {
            const copia = { coluna, op };
            const mesma = (p: Copia) => chaveDe(p) === chaveDe(copia);
            if (emCurso(mesma) || situacoes.get(chaveDe(copia))?.estado === "criando") return;
            setExistentes((outras) => ({ ...outras, [chaveDe(copia)]: undefined }));
            pedir(copia);
        },
    };
}
