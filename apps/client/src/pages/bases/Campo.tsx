import { useId, type ReactNode, type RefObject } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type CampoProps = {
    rotulo: string;
    valor: string;
    aoMudar: (texto: string) => void;
    /** Ao lado do rótulo, o formato que se espera. */
    dica?: string;
    exemplo?: string;
    /** O que há a dizer sobre o que está escrito, sem ser erro. */
    recado?: ReactNode;
    erro?: string;
    aoSair?: () => void;
    refCampo?: RefObject<HTMLInputElement>;
    className?: string;
};

/**
 * Rótulo, campo e, embaixo, o que há a dizer. São dois elementos soltos: num `flex-wrap` com vários campos, as frases
 * ficam depois de todos, com a largura inteira, e não espremidas sob um campo estreito.
 */
export function Campo({ rotulo, valor, aoMudar, dica, exemplo, recado, erro, aoSair, refCampo, className }: CampoProps) {
    const id = useId();
    const explicado = [dica && `${id}-dica`, recado && `${id}-recado`, erro && `${id}-erro`].filter(Boolean).join(" ");
    return (
        <>
            <div className={cn("mt-3 min-w-0", className)}>
                <div className="flex items-baseline justify-between gap-3">
                    <label htmlFor={id} className="font-semibold leading-5">
                        {rotulo}
                    </label>
                    {dica && (
                        <span id={`${id}-dica`} className="text-[13px] text-muted-foreground">
                            {dica}
                        </span>
                    )}
                </div>
                <Input
                    ref={refCampo}
                    id={id}
                    className="mt-1.5 h-9 aria-[invalid=true]:border-marca-erro"
                    autoComplete="off"
                    required
                    placeholder={exemplo}
                    aria-invalid={erro ? true : undefined}
                    aria-describedby={explicado || undefined}
                    value={valor}
                    onChange={(e) => aoMudar(e.target.value)}
                    onBlur={aoSair}
                />
            </div>
            {(recado || erro) && (
                <div className="order-1 w-full text-[13px] leading-5 [overflow-wrap:anywhere]">
                    {recado && (
                        <div id={`${id}-recado`} className="mt-1">
                            {recado}
                        </div>
                    )}
                    {erro && (
                        <p id={`${id}-erro`} className="mt-1">
                            {erro}
                        </p>
                    )}
                </div>
            )}
        </>
    );
}
