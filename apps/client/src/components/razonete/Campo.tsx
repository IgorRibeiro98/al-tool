import { useId, type ReactNode, type Ref } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type CampoProps = {
    rotulo: string;
    /** Na conta em T, o nome já está na espinha: aqui, só o leitor de tela o ouve. */
    rotuloNaEspinha?: boolean;
    valor: string;
    aoMudar: (texto: string) => void;
    /** Dá para deixar vazio. Diga isso na `dica`. */
    opcional?: boolean;
    /** Ao lado do rótulo, o formato que se espera. */
    dica?: string;
    exemplo?: string;
    /** O que há a dizer sobre o que está escrito, sem ser erro. */
    recado?: ReactNode;
    erro?: string;
    /** O `id` de um texto que explica o campo e fica em outro lugar. */
    explicadoPor?: string;
    aoSair?: () => void;
    refCampo?: Ref<HTMLInputElement>;
    className?: string;
};

/**
 * Rótulo, campo e, embaixo, o que há a dizer. São dois elementos soltos: num `flex-wrap` com vários campos, as frases
 * ficam depois de todos, com a largura inteira, e não espremidas sob um campo estreito.
 */
export function Campo({ rotulo, rotuloNaEspinha, valor, aoMudar, opcional, dica, exemplo, recado, erro, explicadoPor, aoSair, refCampo, className }: CampoProps) {
    const id = useId();
    const explicado = [dica && `${id}-dica`, recado && `${id}-recado`, erro && `${id}-erro`, explicadoPor].filter(Boolean).join(" ");
    return (
        <>
            <div className={cn("min-w-0", !rotuloNaEspinha && "mt-3", className)}>
                {!rotuloNaEspinha && (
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
                )}
                <Input
                    ref={refCampo}
                    id={id}
                    aria-label={rotuloNaEspinha ? rotulo : undefined}
                    className={cn("h-9 aria-[invalid=true]:border-marca-erro", !rotuloNaEspinha && "mt-1.5")}
                    autoComplete="off"
                    required={!opcional}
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
