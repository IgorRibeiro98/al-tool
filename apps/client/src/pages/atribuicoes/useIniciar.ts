import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, naoExiste } from "@/hooks/useNotas";
import { startRun } from "@/services/atribuicaoService";
import { focarNome } from "./textos";

/** Outra janela a iniciou. */
export const jaComecou = (erro: unknown) => (erro as { response?: { status?: number } })?.response?.status === 409;

/** Põe uma atribuição na fila. */
export function useIniciar(atualizar: () => Promise<unknown>) {
    const cache = useQueryClient();
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const emCurso = useRef(new Set<number>());
    const [pedidas, setPedidas] = useState<number[]>([]);
    const [falhas, setFalhas] = useState<Record<number, string | undefined>>({});

    const iniciar = async (id: number, botao: HTMLElement) => {
        if (emCurso.current.has(id)) return;
        emCurso.current.add(id);
        setPedidas((ids) => [...ids, id]);
        setFalhas((antes) => ({ ...antes, [id]: undefined }));
        let falha: string | undefined;
        try {
            await startRun(id);
        } catch (erro) {
            // Outra janela a iniciou ou a excluiu: a lista mostra.
            if (!jaComecou(erro) && !naoExiste(erro)) falha = explicarFalha("A cópia não começou", erro);
        }
        if (!falha && document.activeElement === botao) focarNome(id); // o botão vai sumir
        // As bases também: ela escreve na de destino, e é a lista delas que diz que há uma em curso.
        await Promise.all([atualizar(), cache.invalidateQueries({ queryKey: basesQueryKey })]);
        setFalhas((antes) => ({ ...antes, [id]: falha }));
        emCurso.current.delete(id);
        setPedidas((ids) => ids.filter((i) => i !== id));
    };

    return { iniciar, iniciando: (id: number) => pedidas.includes(id), falha: (id: number) => falhas[id] };
}
