import { lendo, prontaParaLer, releituraFalhou } from "@/lib/bases";

/**
 * `fila`: vai ser lida, sem ninguém fazer nada. `falhou`: não tem dados. `releitura`: falhou, mas valem os de antes.
 * `parada`: nunca foi lida, e espera a pessoa pedir.
 */
export type Leitura = "fila" | "lendo" | "falhou" | "releitura" | "parada" | "lida";

export const LER = "Ler arquivo";
export const LER_DE_NOVO = "Ler o arquivo de novo";

type Contexto = {
    /** A leitura automática está ligada. */
    automatica: boolean;
    /** A pessoa pediu para ler, e a lista ainda não mostra. */
    pedida: boolean;
};

export function leituraDe(base: Base, { automatica, pedida }: Contexto): Leitura {
    if (lendo(base)) return base.ingest_status === "RUNNING" ? "lendo" : "fila";
    if (pedida || (automatica && prontaParaLer(base))) return "fila";
    if (releituraFalhou(base)) return "releitura";
    if (base.tabela_sqlite) return "lida";
    return base.ingest_status === "FAILED" || base.conversion_status === "FAILED" ? "falhou" : "parada";
}
