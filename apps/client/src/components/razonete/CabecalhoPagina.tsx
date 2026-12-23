import type { ReactNode } from "react";

/** Título da página, uma linha de apoio e, à direita, as ações (`children`). */
export function CabecalhoPagina({ titulo, apoio, children }: { titulo: string; apoio?: ReactNode; children?: ReactNode }) {
    return (
        <header className="flex shrink-0 items-start gap-6 px-5 pb-3 pt-4">
            <div className="min-w-0 flex-1">
                <h1 className="titulo text-balance text-[22px] leading-tight [overflow-wrap:anywhere]">{titulo}</h1>
                {apoio && <div className="mt-1 text-[13px] leading-5 text-muted-foreground">{apoio}</div>}
            </div>
            {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
        </header>
    );
}
