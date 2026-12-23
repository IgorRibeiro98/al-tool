import type { ReactNode } from "react";

/** Preso embaixo da página: à esquerda, o que vai acontecer; à direita, os botões. */
export function RodapeAcoes({ resumo, children }: { resumo: ReactNode; children: ReactNode }) {
    return (
        <footer className="sticky bottom-0 z-10 flex shrink-0 items-center gap-4 border-t bg-card px-5 py-3 text-sm">
            <div className="min-w-0 flex-1">{resumo}</div>
            <div className="flex shrink-0 items-center gap-2">{children}</div>
        </footer>
    );
}
