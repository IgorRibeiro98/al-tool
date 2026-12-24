import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Coluna } from "@/services/notasService";
import { textoDe } from "./medidas";

/** Texto cinza dentro de uma linha: sobre o fundo dela marcada, ou sob o mouse, ele ficaria abaixo de 4,5:1. */
export const APOIO = "text-muted-foreground group-hover/linha:text-foreground group-aria-selected/linha:text-foreground";

/** Título de coluna. `lado` só é lido em voz alta: na tela, quem diz o lado é a posição. */
export function Titulo({ texto, lado, numero = false }: { texto: string; lado: string; numero?: boolean }) {
    return (
        <div
            role="columnheader"
            aria-label={`${texto}, ${lado}`}
            title={texto}
            className={cn("px-2 py-1 text-[13px] leading-5 text-muted-foreground", numero ? "text-right" : "truncate")}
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

export function CelulaVazia({ children }: { children: ReactNode }) {
    return (
        <div role="gridcell" className="flex flex-wrap items-center gap-x-3 px-2 py-5 leading-5">
            {children}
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
