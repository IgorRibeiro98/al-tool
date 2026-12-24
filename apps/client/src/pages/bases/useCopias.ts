import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { baseColumnsQueryKey, basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, retry } from "@/hooks/useNotas";
import { createDerivedColumn, getDerivedColumnJobs } from "@/services/baseService";
import { usePedidos, type Recado } from "./usePedidos";

export type Operacao = "ABS" | "INVERTER";
const COPIA = { ABS: "cópia sem sinal", INVERTER: "cópia com sinal trocado" } as const;

type Copia = { coluna: string; op: Operacao };
/** `antes`: as colunas que a base já tinha. Sem `destino`, ela é grande e o servidor ainda está copiando. */
type Resposta = { antes: string[]; destino?: string };
type Job = {
    id: number;
    source_column: string;
    target_column?: string | null;
    operation: Operacao;
    status: JobStatus;
    erro?: string | null;
    created_at: string;
};
type Situacao = Copia &
    Partial<Resposta> & { estado: "criando" | "falhou" | "pronta"; motivo: string; job?: Job; aoDispensar?: () => void };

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
    // O servidor guarda as falhas. A que a pessoa dispensou não volta enquanto o app estiver aberto.
    const chaveDasDispensadas = ["copias dispensadas", base.id];
    const { data: dispensadas } = useQuery<number[]>({
        queryKey: chaveDasDispensadas,
        queryFn: () => [],
        initialData: [],
        staleTime: Infinity,
        gcTime: Infinity,
    });
    const daBase = () => cache.getQueryData<BaseColumn[]>(baseColumnsQueryKey(base.id)) ?? [];
    const { pedidos, pedir, emCurso, esquecer } = usePedidos<Copia, Resposta>(base.id, "copia", {
        fazer: async ({ coluna, op }) => {
            const antes = daBase().map((c) => c.sqlite_name);
            const { data } = await createDerivedColumn(base.id, coluna, op);
            return { antes, destino: data.background ? undefined : data.column };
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
        const estado = copiando(job) ? "criando" : job.status === "DONE" || velha || dispensadas.includes(job.id) ? "pronta" : "falhou";
        const aoDispensar = () => cache.setQueryData(chaveDasDispensadas, [...dispensadas, job.id]);
        situacoes.set(chaveDe(copia), { ...copia, estado, motivo, job, destino: job.target_column ?? undefined, aoDispensar });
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
        else if (situacoes.has(chave)) situacoes.get(chave)!.antes = resposta?.antes;
    }

    const terminou = async ({ coluna, op, destino, antes, job }: Situacao) => {
        if (!destino) return;
        // O pedido só termina com a tela atualizada. O trabalho do servidor, não.
        if (job) await cache.invalidateQueries({ queryKey: [...basesQueryKey, base.id] });
        const titulo = daBase().find((c) => c.sqlite_name === destino)?.excel_name || destino;
        const jaExiste = antes?.includes(destino) && `A ${COPIA[op]} já existe: ${titulo}.`;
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
