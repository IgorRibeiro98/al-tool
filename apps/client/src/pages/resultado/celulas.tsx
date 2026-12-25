import type { ReactNode } from "react";
import type { Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import type { Coluna } from "@/services/notasService";
import { NOMES_DOS_LADOS } from "./filtros";
import { textoDe } from "./medidas";

/** Texto cinza dentro de uma linha: sobre o fundo dela marcada, ou sob o mouse, ele ficaria abaixo de 4,5:1. */
export const APOIO = "text-muted-foreground group-hover/linha:text-foreground group-aria-selected/linha:text-foreground";

/**
 * Com `data-antigo`, o que está na tela ainda é do pedido anterior. A transição só amacia a entrada da marca: o que
 * chega já chega inteiro. Quem pede menos movimento vê a mesma marca, sem a transição (`index.css`).
 */
export const PODE_SER_ANTIGO = "data-[antigo]:opacity-60 data-[antigo]:transition-opacity data-[antigo]:duration-[120ms]";

/** Título de coluna. `lado` só é lido em voz alta: na tela, quem diz o lado é a posição. */
export function Titulo({ texto, lado, numero = false }: { texto: string; lado: Lado; numero?: boolean }) {
    return (
        <div
            role="columnheader"
            aria-label={`${texto}, ${NOMES_DOS_LADOS[lado].toLowerCase()}`}
            title={texto}
            className={cn("px-2 py-1 text-[13px] leading-5 text-muted-foreground", numero ? "text-right [overflow-wrap:anywhere]" : "truncate")}
        >
            {texto}
        </div>
    );
}

/** `mais` é quantas outras linhas a nota tem deste lado: aqui só aparece a primeira. */
export function CelulaDeTexto({ coluna, valor, mais = 0 }: { coluna?: Coluna; valor?: unknown; mais?: number }) {
    const texto = coluna ? textoDe(coluna, valor) : "";
    return (
        <div role="gridcell" className={cn("flex gap-1.5 px-2 py-1.5 leading-5", coluna?.monetaria && "justify-end")}>
            <span className="truncate" title={texto || undefined}>
                {texto}
            </span>
            {mais > 0 && (
                <span className="shrink-0 font-semibold" title={`${mais + 1} linhas deste lado. O valor é a soma delas.`}>
                    +{mais}
                </span>
            )}
        </div>
    );
}

/** No lugar das linhas. Sem `aoLimpar`, não há busca a limpar. */
export type Vazio = { texto: string; aoLimpar?: () => void };

export function CelulaVazia({ texto, aoLimpar, colunas }: Vazio & { colunas: number }) {
    return (
        <div role="gridcell" aria-colspan={colunas} className="flex flex-wrap items-center gap-x-3 px-2 py-5 leading-5">
            <span>{texto}</span>
            {aoLimpar && (
                <button
                    type="button"
                    onClick={aoLimpar}
                    className="min-h-7 rounded font-semibold underline decoration-linha underline-offset-4 hover:decoration-foreground"
                >
                    Limpar busca
                </button>
            )}
        </div>
    );
}

export function CelulaDeValor({ children }: { children: ReactNode }) {
    return (
        <div role="gridcell" className="whitespace-nowrap px-2 py-1.5 text-right font-semibold leading-5">
            {children}
        </div>
    );
}
