import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { lendo, prontaParaLer } from "@/lib/bases";
import { basesQueryKey } from "./useBases";
import { useLeituraAutomatica } from "./usePreferencias";

export type Fim = { lidas: Base[]; falhas: Base[] };

/** Muda quando uma leitura começa e quando termina, mesmo que tenha sido inteira entre uma consulta e outra. */
const marca = (b: Base) => (lendo(b) ? "lendo" : `${b.ingest_status} ${b.ingest_job?.id}`);

/**
 * Quando uma leitura termina, atualiza o que depende dela e conta a `aoTerminar`: as falhas na hora, e as que deram
 * certo todas juntas, quando não há mais nada para ler. O que terminou antes de o app abrir não conta.
 */
export function useFimDasLeituras(bases: Base[] | undefined, aoTerminar: (fim: Fim) => void) {
    const cache = useQueryClient();
    const [ligada] = useLeituraAutomatica();
    const antes = useRef<Map<number, string> | null>(null);
    const lidas = useRef(new Set<number>());
    const avisar = useRef(aoTerminar);
    useEffect(() => {
        avisar.current = aoTerminar;
    });

    useEffect(() => {
        if (!bases) return;
        const eram = antes.current;
        antes.current = new Map(bases.map((b) => [b.id, marca(b)]));
        const terminaram = bases.filter((b) => {
            const era = eram?.get(b.id);
            return era !== undefined && era !== marca(b) && ["DONE", "FAILED"].includes(b.ingest_status ?? "") && !lendo(b);
        });
        const falhas = terminaram.filter((b) => b.ingest_status === "FAILED");
        terminaram.forEach((b) => lidas.current.add(b.id));
        falhas.forEach((b) => lidas.current.delete(b.id));
        if (terminaram.length > 0) {
            // As linhas, as colunas, os avisos e o mês que falta conciliar mudam junto.
            for (const queryKey of [basesQueryKey, ["avisos", "base"], ["conciliacoes"]]) void cache.invalidateQueries({ queryKey });
        }

        const aindaHa = bases.some((b) => lendo(b) || (ligada && prontaParaLer(b)));
        const juntas = aindaHa ? [] : bases.filter((b) => lidas.current.has(b.id));
        if (!aindaHa) lidas.current.clear();
        if (juntas.length + falhas.length > 0) avisar.current({ lidas: juntas, falhas });
    }, [bases, ligada, cache]);
}
