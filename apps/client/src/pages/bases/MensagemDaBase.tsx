import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";

/** O que cabe em três linhas de `max-w-[60ch]`. Um erro de CSV pode ter dezenas. */
const CABE = { letras: 180, linhas: 3 };

type MensagemDaBaseProps = { children: string; grave?: boolean };

/** O que há a dizer sobre uma base. Comprida, aparece cortada, com o botão que mostra o resto. */
export function MensagemDaBase({ children: texto, grave }: MensagemDaBaseProps) {
    const [inteira, setInteira] = useState(false);
    const comprida = texto.length > CABE.letras || texto.split("\n").length > CABE.linhas;
    return (
        <div className="mt-1 flex items-start gap-1.5 leading-5">
            <TriangleAlert aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", grave ? "text-marca-erro" : "text-marca-aviso")} />
            <div className="min-w-0">
                <p className={cn("max-w-[60ch] whitespace-pre-line [overflow-wrap:anywhere]", comprida && !inteira && "line-clamp-3")}>{texto}</p>
                {comprida && (
                    <button
                        type="button"
                        aria-expanded={inteira}
                        onClick={() => setInteira(!inteira)}
                        className={cn(ELO, "inline-flex min-h-7 items-center")}
                    >
                        {inteira ? "Recolher a mensagem" : "Ver a mensagem inteira"}
                    </button>
                )}
            </div>
        </div>
    );
}
