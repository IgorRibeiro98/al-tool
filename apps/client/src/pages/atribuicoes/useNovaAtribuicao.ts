import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useBasesQuery, useColunasDasBases } from "@/hooks/useBases";
import { mensagemDoErro, retry } from "@/hooks/useNotas";
import { LADOS, type Lado } from "@/lib/bases";
import { semEnvelope } from "@/lib/envelope";
import { fetchKeysPairs } from "@/services/keysPairsService";
import { basesDoLado } from "../conciliacoes/basesDaNova";
import type { ChaveCadastrada } from "../regras/chavesCadastradas";
import { tituloDaDerivada } from "../regras/useLadoDaRegra";
import { colunasDoPar, type Titulo } from "./escolhaDaCopia";

/** As bases e as chaves, de que a tela precisa para abrir. */
export function useNovaAtribuicao() {
    // Uma base escolhida pode ser lida de novo ou excluída em outra janela.
    const bases = useBasesQuery({ refetchOnMount: "always", refetchOnWindowFocus: "always" });
    const pares = useQuery({
        queryKey: ["keysPairs"],
        queryFn: async () => semEnvelope<ChaveCadastrada[] | undefined>(await fetchKeysPairs()) ?? [],
        // Quem volta de criar uma chave tem de achá-la, e outra janela pode ter mudado uma escolhida.
        staleTime: 0,
        refetchOnWindowFocus: "always",
        retry,
    });
    const precisa = [bases, pares];
    const pronto = precisa.every((q) => q.data !== undefined && (q.isFetchedAfterMount || !q.isFetching));
    // Depois de abrir, uma consulta que falha ou recomeça não pode tirar da tela o que já foi escolhido.
    const [abriu, setAbriu] = useState(false);
    if (pronto && !abriu) setAbriu(true);
    const falhas = precisa.filter((q) => q.data === undefined && q.isError && !q.isFetching);
    return {
        estado: abriu ? ("aberta" as const) : falhas.length > 0 ? ("falha" as const) : ("carregando" as const),
        bases: bases.data ?? [],
        pares: pares.data ?? [],
        mensagemDaFalha: mensagemDoErro(falhas[0]?.error),
        tentarDeNovo: () => falhas.forEach((q) => void q.refetch()),
    };
}

/** Em quantas outras bases procurar o título de uma coluna que a escolhida não tem. */
const OUTRAS = 5;

/** O título das colunas que as chaves usam. A chave só guarda o nome interno, e a base escolhida pode não ter a coluna. */
export function useTitulosDasChaves(bases: Base[], pares: ChaveCadastrada[], daBase: Record<Lado, BaseColumn[] | undefined>, chegando: boolean): Titulo {
    const conhecidas = (lado: Lado) => new Set(daBase[lado]?.map((c) => c.sqlite_name));
    const procurar = LADOS.map((lado) => {
        const tem = conhecidas(lado);
        const falta = !chegando && pares.some((par) => colunasDoPar(par)[lado].some((c) => !tem.has(c)));
        return falta ? basesDoLado(bases, lado).filter((b) => b.tabela_sqlite).slice(0, OUTRAS).map((b) => b.id) : [];
    });
    const respostas = useColunasDasBases(procurar.flat());
    const doLado = { a: respostas.slice(0, procurar[0].length), b: respostas.slice(procurar[0].length) };
    const titulosDe = (colunas: BaseColumn[] = []) => new Map(colunas.map((c) => [c.sqlite_name, c.excel_name?.trim() || c.sqlite_name]));
    const daEscolhida = { a: titulosDe(daBase.a), b: titulosDe(daBase.b) };
    return (lado, coluna) => {
        // Numa outra base, a ABS de uma coluna de valor de antes se chamaria só "ABS", que nesta é a de agora.
        const titulo = daEscolhida[lado].get(coluna) ?? tituloDaDerivada(coluna, daEscolhida[lado]);
        if (titulo) return titulo;
        const outras = doLado[lado].map((q) => titulosDe(q.data)).find((titulos) => titulos.has(coluna));
        if (outras) return outras.get(coluna)!;
        return chegando || doLado[lado].some((q) => q.isPending) ? null : coluna;
    };
}
