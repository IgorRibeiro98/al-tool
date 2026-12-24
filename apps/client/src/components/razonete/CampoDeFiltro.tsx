import { Search, X } from "lucide-react";
import type { RefObject } from "react";
import { cn } from "@/lib/utils";
import { BUSCA } from "./estilo";

type CampoDeFiltroProps = {
    /** O nome do campo, que também aparece dentro dele enquanto está vazio. */
    rotulo: string;
    valor: string;
    aoMudar: (texto: string) => void;
    refCampo: RefObject<HTMLInputElement>;
    className?: string;
};

/** Filtra, a cada letra, o que já está na tela. */
export function CampoDeFiltro({ rotulo, valor, aoMudar, refCampo, className }: CampoDeFiltroProps) {
    return (
        <div role="search" className={cn(BUSCA.moldura, className)}>
            <Search aria-hidden="true" className="ml-2.5 size-4 shrink-0 text-muted-foreground" />
            <input
                ref={refCampo}
                type="search"
                aria-label={rotulo}
                placeholder={rotulo}
                autoComplete="off"
                spellCheck={false}
                value={valor}
                onChange={(e) => aoMudar(e.target.value)}
                className={BUSCA.texto}
            />
            {valor && (
                <button
                    type="button"
                    aria-label="Limpar campo"
                    onClick={() => {
                        aoMudar("");
                        refCampo.current?.focus();
                    }}
                    className={BUSCA.limpar}
                >
                    <X className="size-4" />
                </button>
            )}
        </div>
    );
}
