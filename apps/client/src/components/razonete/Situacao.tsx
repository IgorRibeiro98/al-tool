import type { ReactNode } from "react";
import { inteiro } from "@/lib/formato";
import { SITUACOES, totalDeNotas, type Contagem, type Situacao } from "@/lib/situacao";
import { cn } from "@/lib/utils";

const MARCAS: Record<Situacao, { cor: string; forma: ReactNode }> = {
    dif: {
        cor: "text-marca-aviso",
        forma: (
            <>
                <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M5 1a4 4 0 0 0 0 8z" fill="currentColor" />
            </>
        ),
    },
    nao: { cor: "text-marca-erro", forma: <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="2" /> },
    nav: { cor: "text-muted-foreground", forma: <rect y="3" width="10" height="4" rx="2" fill="currentColor" /> },
    conc: { cor: "text-success", forma: <circle cx="5" cy="5" r="5" fill="currentColor" /> },
};

/** Decorativa: o nome da situação vai em texto, ao lado. */
export function MarcaSituacao({ situacao }: { situacao: Situacao }) {
    const { cor, forma } = MARCAS[situacao];
    return (
        <svg aria-hidden="true" viewBox="0 0 10 10" className={cn("inline-block size-2.5 shrink-0", cor)}>
            {forma}
        </svg>
    );
}

const SEGMENTOS: Record<Situacao, { fundo: string; um: string; varios: string }> = {
    dif: { fundo: "bg-warning", um: "com diferença", varios: "com diferença" },
    nao: { fundo: "bg-marca-erro", um: "não encontrada", varios: "não encontradas" },
    nav: { fundo: "bg-muted-foreground", um: "não avaliada", varios: "não avaliadas" },
    conc: { fundo: "bg-success", um: "conciliada", varios: "conciliadas" },
};

/** Com `destaque`, as outras situações ficam apagadas. */
export function BarraProporcional({ contagem, destaque }: { contagem: Contagem; destaque?: Situacao }) {
    const rotulo = SITUACOES.map(({ id }) => {
        const { um, varios } = SEGMENTOS[id];
        return `${inteiro(contagem[id])} ${contagem[id] === 1 ? um : varios}`;
    }).join(", ");
    return (
        <div role="img" aria-label={rotulo} className={cn("flex h-2 gap-0.5", totalDeNotas(contagem) === 0 && "bg-muted")}>
            {SITUACOES.filter(({ id }) => contagem[id] > 0).map(({ id }) => (
                <span
                    key={id}
                    className={cn("min-w-[5px] basis-0", SEGMENTOS[id].fundo, destaque && destaque !== id && "opacity-35")}
                    style={{ flexGrow: contagem[id] }}
                />
            ))}
        </div>
    );
}
