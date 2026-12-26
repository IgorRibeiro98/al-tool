import type { ReactNode } from "react";
import type { Lado } from "@/lib/bases";
import type { Proposta } from "@/services/sugestaoDeRegraService";
import type { useColunasDaPlanilha } from "../colunasDaPlanilha";
import type { Escolhas, Lida } from "./proposta";

/** O que falta para salvar, e o campo que recebe o foco. */
export type Impede = { campo: string; texto: string };

export type APropostaProps = {
    proposta: Proposta;
    escolhas: Escolhas;
    lida: Lida;
    /** `procurar`: a mudança pede contagens novas. */
    mudar: (partes: Partial<Escolhas>, procurar?: boolean) => void;
    /** Se as contagens da proposta são as do que está na tela. */
    contagem: "chegando" | "pronta" | "sem";
    erros: Impede[];
    refDe: (campo: string) => (elemento: HTMLElement | null) => void;
    focarDepois: (campo: string) => void;
};
export type Partes = APropostaProps & {
    lados: Record<Lado, ReturnType<typeof useColunasDaPlanilha>>;
    /** O texto, se a contagem é a do que está na tela. */
    contado: (texto: string) => string;
    erroDe: (campo: string) => string | undefined;
};

export const Prova = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-5 [overflow-wrap:anywhere]">{children}</p>;

/** Um par de colunas, a da contábil e a da fiscal. */
export const DOIS_LADOS = "grid grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] gap-x-2";
