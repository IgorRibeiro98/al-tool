import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";
import type { Aviso } from "./ficouDeFora";

/** O que não pôde voltar, antes do T. Com muitos, rolam aqui: o espaço é das bases e das regras. */
export function AvisosDaNova({ avisos }: { avisos: Aviso[] }) {
    return (
        <ul className="mx-5 mb-3 max-h-24 shrink-0 space-y-1 overflow-y-auto text-sm leading-5">
            {avisos.map((aviso) => (
                <UmAviso key={aviso.frase} {...aviso} />
            ))}
        </ul>
    );
}

function UmAviso({ frase, nomes }: Aviso) {
    const [aberto, setAberto] = useState(false);
    const texto = `${[frase, nomes.join("; ")].filter(Boolean).join(": ")}.`;
    const cortado = nomes.length > 0 && !aberto;
    return (
        <li className="flex gap-2">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-marca-aviso" />
            <span className={cn("min-w-0", cortado ? "truncate" : "[overflow-wrap:anywhere]")}>{texto}</span>
            {nomes.length > 0 && (
                <button
                    type="button"
                    aria-expanded={aberto}
                    onClick={() => setAberto(!aberto)}
                    className={cn(ELO, "-my-1 inline-flex min-h-7 shrink-0 items-center self-start")}
                >
                    {aberto ? "Recolher" : "Ver todas"}
                </button>
            )}
        </li>
    );
}
