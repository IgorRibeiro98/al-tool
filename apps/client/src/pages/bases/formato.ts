import type { Mutation, QueryClient } from "@tanstack/react-query";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha } from "@/hooks/useNotas";
import { basesParaEscolher } from "@/lib/bases";
import { patchBase, reuseMonetaryFlags } from "@/services/baseService";

type Quem = Pick<Base, "tipo" | "subtype"> & { id?: number };

/** O formato de `b` serve para `quem`: é do mesmo lado, já foi lida e, se há subtipo, é do mesmo. */
export const serveDeFormato = (b: Base, quem: Quem) =>
    b.id !== quem.id && b.tipo === quem.tipo && !!b.tabela_sqlite && (!quem.subtype || b.subtype === quem.subtype);

export const basesDeFormato = (bases: Base[], quem: Quem) => basesParaEscolher(bases.filter((b) => serveDeFormato(b, quem)));

/** A referência já foi trocada, e as marcas de dinheiro não passaram. */
export class MarcasNaoPassaram extends Error {
    readonly response: unknown;
    /** `leituras`: as da base quando a referência foi gravada. Uma leitura depois disso já copia as marcas. */
    constructor(erro: unknown, readonly leituras: number | undefined) {
        super("as marcas de dinheiro não passaram");
        this.response = (erro as { response?: unknown }).response;
    }
}

/** Guarda a referência e copia dela as marcas de dinheiro. Devolve quantas colunas mudaram. */
export async function usarFormatoDe(baseId: number, referencia: number): Promise<number> {
    const { data: gravada } = await patchBase(baseId, { reference_base_id: referencia });
    try {
        // Sem `override`, o servidor só conta as colunas que mudaram de verdade.
        const { data } = await reuseMonetaryFlags(referencia, { targetBaseIds: [baseId], matchBy: "excel_name" });
        return data.details?.[0]?.updated ?? 0;
    } catch (erro) {
        throw new MarcasNaoPassaram(erro, gravada.data.leituras);
    }
}

export const porQueNaoTrocou = (erro: unknown) =>
    explicarFalha(
        erro instanceof MarcasNaoPassaram
            ? "A base de referência foi trocada, mas as marcas de dinheiro não passaram"
            : "Não foi possível trocar o formato",
        erro,
    );

export const quantasMudaram = (n: number) =>
    n === 0 ? "Nenhuma coluna mudou." : n === 1 ? "1 coluna passou a ser dinheiro." : `${n} colunas passaram a ser dinheiro.`;

export const chaveDaParecida = (baseId: number) => [...basesQueryKey, baseId, "parecida"];

/** O tipo, em `usePedidos`, das cópias pedidas pela sugestão. */
export const COPIA_DE_FORMATO = "formato";
/** As pedidas no painel, que mostra ele mesmo o resultado. */
export const COPIA_NO_PAINEL = "formato no painel";
/** Todas, de qualquer base, para `useIsMutating`. */
export const COPIAS_DE_FORMATO = {
    predicate: ({ options: { mutationKey: chave } }: Mutation<unknown, Error, unknown, unknown>) =>
        chave?.[0] === basesQueryKey[0] && (chave[2] === COPIA_DE_FORMATO || chave[2] === COPIA_NO_PAINEL),
};

/** O que a sugestão disse antes não vale mais, ou já foi visto. `quais`: sem ele, todas as que terminaram. */
export function esquecerCopias(cache: QueryClient, baseId: number, quais?: "success") {
    const copias = cache.getMutationCache();
    copias
        .findAll({ mutationKey: [...basesQueryKey, baseId, COPIA_DE_FORMATO] })
        .filter((m) => (quais ? m.state.status === quais : m.state.status !== "pending"))
        .forEach((m) => copias.remove(m));
}
