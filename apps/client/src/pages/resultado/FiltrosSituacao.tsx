import type { ReactNode } from "react";
import { BarraProporcional, MarcaSituacao } from "@/components/razonete/Situacao";
import { inteiro } from "@/lib/formato";
import type { Contagem } from "@/lib/situacao";
import { cn } from "@/lib/utils";
import type { Filtro } from "./filtros";

type FiltrosSituacaoProps = {
    filtros: Filtro[];
    atual: string;
    aoEscolher: (id: string) => void;
    /** Para a barra proporcional. Sem ela, a rodada não comparou as bases. */
    contagem?: Contagem;
    /** À direita: o que muda a tabela, e não as notas. */
    children: ReactNode;
};

export function FiltrosSituacao({ filtros, atual, aoEscolher, contagem, children }: FiltrosSituacaoProps) {
    return (
        <div className="shrink-0">
            {contagem && <BarraProporcional contagem={contagem} destaque={filtros.find((f) => f.id === atual)?.situacao} />}
            <div className="mt-0.5 flex items-start justify-between gap-4">
                <div role="group" aria-label="Situação" className="-ml-2.5 flex flex-wrap gap-0.5">
                    {filtros.map(({ id, nome, total, situacao }) => (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={id === atual}
                            onClick={() => aoEscolher(id)}
                            className={cn(
                                "flex h-9 items-center gap-1.5 whitespace-nowrap px-2.5 text-sm transition-colors hover:bg-muted hover:text-foreground",
                                contagem ? "rounded-b-md" : "rounded-md",
                                id === atual ? "bg-muted font-semibold" : "text-muted-foreground",
                            )}
                        >
                            {situacao && <MarcaSituacao situacao={situacao} />}
                            {nome} <span className="font-semibold text-foreground">{inteiro(total)}</span>
                        </button>
                    ))}
                </div>
                {children}
            </div>
        </div>
    );
}
