import type { ComponentPropsWithoutRef, ReactNode } from "react";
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

type AtributosDaLinha = Omit<ComponentPropsWithoutRef<"div">, "role" | "style" | "children">;

type RazoneteCabecalhoProps = LadosDoT &
    AtributosDaLinha & {
        /** Quantas colunas cada parte cobre, quando as linhas são divididas: sem isso, o leitor de tela troca os lados. */
        vaos?: readonly [number, number, number];
        /** Fora de um `role="table"`, como no formulário em T: sem os papéis de tabela, os títulos são de quem usa. */
        semTabela?: boolean;
    };

export function RazoneteCabecalho({
    esquerda,
    centro,
    direita,
    colunas = COLUNAS,
    vaos,
    semTabela = false,
    className,
    ...props
}: RazoneteCabecalhoProps) {
    const papel = semTabela ? undefined : "columnheader";
    return (
        <div
            {...props}
            role={semTabela ? undefined : "row"}
            className={cn(
                "grid items-end border-b-[3px] border-foreground text-sm [&>*]:min-w-0 [&>*]:px-4 [&>*]:pb-1.5",
                className,
            )}
            style={{ gridTemplateColumns: colunas }}
        >
            <div role={papel} aria-colspan={vaos?.[0]} className="titulo text-[17px]">
                {esquerda}
            </div>
            <div role={papel} aria-colspan={vaos?.[1]} className="text-center text-muted-foreground">
                {centro}
            </div>
            <div role={papel} aria-colspan={vaos?.[2]} className="titulo text-[17px]">
                {direita}
            </div>
        </div>
    );
}

type RazoneteLinhaProps = LadosDoT &
    AtributosDaLinha & {
        /** Cada parte já traz as suas células, com papel e espaço interno: para telas com várias colunas por lado. */
        dividida?: boolean;
        /** Como no cabeçalho. */
        semTabela?: boolean;
    };

/**
 * Uma linha de texto dá 32px de altura. Para linhas mais altas, `className="[&>*]:py-3.5"`.
 * O fio fica dentro de cada célula: uma borda embaixo cortaria as verticais da espinha.
 */
export function RazoneteLinha({
    esquerda,
    centro,
    direita,
    colunas = COLUNAS,
    dividida = false,
    semTabela = false,
    className,
    ...props
}: RazoneteLinhaProps) {
    const papel = dividida || semTabela ? undefined : "cell";
    return (
        <div
            {...props}
            role={semTabela ? undefined : "row"}
            className={cn(
                "grid min-h-8 text-sm [&>*]:min-w-0 [&>*]:shadow-[inset_0_-1px_0_hsl(var(--border))]",
                !dividida && "[&>*]:px-4 [&>*]:py-1.5",
                className,
            )}
            style={{ gridTemplateColumns: colunas }}
        >
            <div role={papel}>{esquerda}</div>
            <div role={papel} data-espinha="" className={cn("border-x-2 border-foreground", !dividida && "bg-card")}>
                {centro}
            </div>
            <div role={papel}>{direita}</div>
        </div>
    );
}
