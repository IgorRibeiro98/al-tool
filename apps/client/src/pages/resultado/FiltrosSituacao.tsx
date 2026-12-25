import type { ReactNode } from "react";
import { BarraProporcional, MarcaSituacao } from "@/components/razonete/Situacao";
import { inteiro } from "@/lib/formato";
import type { Contagem } from "@/lib/situacao";
import { cn } from "@/lib/utils";
import { PODE_SER_ANTIGO } from "./celulas";
import type { Filtro } from "./filtros";

type FiltrosSituacaoProps = {
    filtros: Array<Omit<Filtro, "pedido">>;
    atual: string;
    aoEscolher: (id: string) => void;
    /** Para a barra proporcional. Nula, não se sabe; sem ela, não há barra. */
    contagem?: Contagem | null;
    /** As contagens ainda são da busca anterior. */
    antigas?: boolean;
    /** À direita: o que muda a tabela, e não as notas. */
    children?: ReactNode;
};

export function FiltrosSituacao({ filtros, atual, aoEscolher, contagem, antigas, children }: FiltrosSituacaoProps) {
    return (
        <div className="shrink-0">
            {contagem !== undefined && (
                <div data-antigo={antigas || undefined} className={cn("h-2", PODE_SER_ANTIGO, !contagem && "bg-muted")}>
                    {contagem && <BarraProporcional contagem={contagem} destaque={filtros.find((f) => f.id === atual)?.situacao} />}
                </div>
            )}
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
                                contagem === undefined ? "rounded-md" : "rounded-b-md",
                                id === atual ? "bg-muted font-semibold" : "text-muted-foreground",
                            )}
                        >
                            {situacao && <MarcaSituacao situacao={situacao} />}
                            {nome}{" "}
                            {total !== null && (
                                <span
                                    data-antigo={antigas || undefined}
                                    className={cn("font-semibold text-foreground", PODE_SER_ANTIGO)}
                                >
                                    {inteiro(total)}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
                {children}
            </div>
        </div>
    );
}
