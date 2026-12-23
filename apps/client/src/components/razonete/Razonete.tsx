import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
 * A conta em T: contábil à esquerda, fiscal à direita e a relação entre as duas na espinha.
 * Quem usa põe o cabeçalho e as linhas, sem espaço entre elas, dentro de um `role="table"` com nome.
 */

const COLUNAS = "minmax(0,1fr) minmax(300px,1.25fr) minmax(0,1fr)";

type LadosDoT = {
    esquerda?: ReactNode;
    centro?: ReactNode;
    direita?: ReactNode;
    /** `grid-template-columns`; o mesmo no cabeçalho e nas linhas. */
    colunas?: string;
};

export function RazoneteCabecalho({ esquerda, centro, direita, colunas = COLUNAS }: LadosDoT) {
    return (
        <div
            role="row"
            className="grid items-end border-b-[3px] border-foreground text-sm [&>*]:min-w-0 [&>*]:px-4 [&>*]:pb-1.5"
            style={{ gridTemplateColumns: colunas }}
        >
            <div role="columnheader" className="titulo text-[17px]">
                {esquerda}
            </div>
            <div role="columnheader" className="text-center text-muted-foreground">
                {centro}
            </div>
            <div role="columnheader" className="titulo text-[17px]">
                {direita}
            </div>
        </div>
    );
}

/**
 * Uma linha de texto dá 32px de altura. Para linhas mais altas, `className="[&>*]:py-3.5"`.
 * O fio fica dentro de cada célula: uma borda embaixo cortaria as verticais da espinha.
 */
export function RazoneteLinha({ esquerda, centro, direita, colunas = COLUNAS, className }: LadosDoT & { className?: string }) {
    return (
        <div
            role="row"
            className={cn(
                "grid min-h-8 text-sm [&>*]:min-w-0 [&>*]:px-4 [&>*]:py-1.5 [&>*]:shadow-[inset_0_-1px_0_hsl(var(--border))]",
                className,
            )}
            style={{ gridTemplateColumns: colunas }}
        >
            <div role="cell">{esquerda}</div>
            <div role="cell" className="border-x-2 border-foreground bg-card">
                {centro}
            </div>
            <div role="cell">{direita}</div>
        </div>
    );
}
