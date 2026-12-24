import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useAnuncioDoFim } from "@/hooks/useAnuncioDoFim";
import { basesQueryKey, useBasesQuery } from "@/hooks/useBases";
import { useListaEmPaginas } from "@/hooks/useListaEmPaginas";
import { mensagemDoErro } from "@/hooks/useNotas";
import { isExportStatusActive } from "@/lib/conciliacaoStatus";
import { isRunActive, listRuns, type AtribuicaoRun, type PaginaDeAtribuicoes } from "@/services/atribuicaoService";
import { fimDaAtribuicao } from "./textos";
import { useEmCurso } from "./useEmCurso";

const INTERVALO_MS = 2000;
/** Ao abrir, o app conta em segundo plano o que é de versão anterior: o número chega sem nada estar rodando. */
const SEM_CONTAGEM_MS = 5000;

const LISTA = ["atribuicoes", "lista"];

/** O que a lista mostra, e quando perguntar de novo. */
export function useAtribuicoes(status?: AtribuicaoRun["status"]) {
    const cache = useQueryClient();
    const { lista, itens: runs, ...mais } = useListaEmPaginas<AtribuicaoRun, PaginaDeAtribuicoes>({
        queryKey: [...LISTA, status ?? "todas"],
        buscar: ({ page, pageSize }) => listRuns(page, pageSize, status),
        intervalo: (runs, ultima) => {
            // Também as que o filtro esconde: elas mudam as contagens.
            const { PENDING = 0, RUNNING = 0 } = ultima?.porSituacao ?? {};
            if (PENDING + RUNNING > 0 || runs.some((r) => isRunActive(r.status) || isExportStatusActive(r.export_status))) return INTERVALO_MS;
            return runs.some((r) => r.status === "DONE" && r.linhas == null) && SEM_CONTAGEM_MS;
        },
        aoVoltar: true,
        manterAnterior: true,
    });
    const bases = useBasesQuery({ refetchOnMount: "always" });
    const { PENDING = 0, RUNNING = 0 } = lista.data?.pages[0].porSituacao ?? {};
    const emCurso = useEmCurso([...LISTA, "em curso"], runs, PENDING + RUNNING > 0 && INTERVALO_MS);
    const vistas = useMemo(() => [...runs, ...(emCurso ?? [])], [runs, emCurso]);
    const anuncio = useAnuncioDoFim(vistas, fimDaAtribuicao, () => void cache.invalidateQueries({ queryKey: basesQueryKey }));

    const porSituacao = lista.data?.pages[0].porSituacao;
    const total = Object.values(porSituacao ?? {}).reduce((soma, n) => soma + n, 0);

    const estado = (): "carregando" | "falha" | "lista" | "nenhuma" => {
        if (!lista.data) return lista.isError ? "falha" : "carregando";
        if (total > 0) return "lista";
        // Ao voltar de Importar ou de Nova atribuição, o que está guardado ainda é o vazio de antes.
        if (lista.isFetchedAfterMount && bases.isFetchedAfterMount && bases.data) return "nenhuma";
        return bases.isError ? "falha" : "carregando";
    };

    return {
        estado: estado(),
        runs,
        porSituacao,
        total,
        bases: bases.data ?? [],
        anuncio,
        /** O que está na tela ainda é do filtro anterior. */
        trocando: lista.isPlaceholderData,
        mensagemDaFalha: mensagemDoErro(lista.error ?? bases.error),
        /** A lista está na tela, mas a última consulta não deu certo. */
        desatualizada: lista.isRefetchError,
        tentarDeNovo: () => void (lista.isError ? lista : bases).refetch(),
        atualizar: useCallback(() => cache.invalidateQueries({ queryKey: LISTA }), [cache]),
        mais,
    };
}
