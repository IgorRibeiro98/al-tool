import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { baseColumnsQueryKey } from "./useBases";

/** Uma conciliação, uma atribuição ou outra janela mudou a base: as colunas dela que as telas guardaram ficam velhas. */
export function useBasesQueMudaram(bases: Base[] | undefined) {
    const cache = useQueryClient();
    const vistas = useRef(new Map<number, number | undefined>());
    useEffect(() => {
        if (!bases) return;
        const antes = vistas.current;
        vistas.current = new Map(bases.map((b) => [b.id, b.versao]));
        for (const { id, versao } of bases) {
            if (antes.has(id) && antes.get(id) !== versao) void cache.invalidateQueries({ queryKey: baseColumnsQueryKey(id) });
        }
    }, [bases, cache]);
}
