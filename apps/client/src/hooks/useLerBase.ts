import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ingestBase } from "@/services/baseService";
import { basesQueryKey } from "./useBases";
import { mensagemDoErro } from "./useNotas";

/** `job`: a leitura mais recente da base quando o pedido foi recusado. Se já há outra, a recusa é passado. */
type Recusa = { texto: string; job?: number };

/** A leitura que a pessoa pede. O que acontece com ela depois, quem acompanha é o LeitorAutomatico. */
export function useLerBase() {
    const cache = useQueryClient();
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const emCurso = useRef(new Set<number>());
    const [pedidas, setPedidas] = useState<number[]>([]);
    const [recusas, setRecusas] = useState<Record<number, Recusa | undefined>>({});

    const ler = async ({ id, ingest_job }: Base) => {
        if (emCurso.current.has(id)) return;
        emCurso.current.add(id);
        setPedidas((ids) => [...ids, id]);
        setRecusas((antes) => ({ ...antes, [id]: undefined }));
        try {
            await ingestBase(id);
            await cache.invalidateQueries({ queryKey: basesQueryKey });
        } catch (erro) {
            console.error("Pedir a leitura da base falhou", erro);
            const motivo = mensagemDoErro(erro);
            const texto = motivo
                ? `A leitura não começou: ${motivo}`
                : "A leitura não começou. O app não respondeu. Veja se ele ainda está aberto e tente de novo.";
            setRecusas((antes) => ({ ...antes, [id]: { texto, job: ingest_job?.id } }));
        }
        emCurso.current.delete(id);
        setPedidas((ids) => ids.filter((i) => i !== id));
    };

    return {
        ler,
        /** Pedida, e a lista ainda não mostra. */
        pedida: (base: Base) => pedidas.includes(base.id),
        /** Por que o último pedido não passou. */
        recusa: (base: Base) => (recusas[base.id]?.job === base.ingest_job?.id ? recusas[base.id]?.texto : undefined),
    };
}
