import { Loader2 } from "lucide-react";
import type { Ref } from "react";
import { RodapeAcoes } from "@/components/razonete/RodapeAcoes";
import { Button } from "@/components/ui/button";
import { MensagemDaBase } from "./MensagemDaBase";

type RodapeDaImportacaoProps = {
    /** `id` da frase. */
    idDaFrase: string;
    total: number;
    /** Quantos ainda não podem ir. */
    incompletos: number;
    recusa: string | null;
    enviando: boolean;
    refImportar: Ref<HTMLButtonElement>;
    aoCancelar: () => void;
};

const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function fraseDe({ total, incompletos, enviando }: Pick<RodapeDaImportacaoProps, "total" | "incompletos" | "enviando">) {
    if (total === 0) return "Falta escolher um arquivo.";
    if (enviando) return `Enviando ${contar(total, "arquivo", "arquivos")}.`;
    if (incompletos > 0) return total === 1 ? "Falta completar o arquivo." : `Falta completar ${incompletos} de ${total} arquivos.`;
    return `${contar(total, "arquivo pronto", "arquivos prontos")} para importar.`;
}

export function RodapeDaImportacao({ idDaFrase, total, incompletos, recusa, enviando, refImportar, aoCancelar }: RodapeDaImportacaoProps) {
    const bases = total === 0 ? "bases" : contar(total, "base", "bases");
    return (
        <>
            {recusa && (
                <div role="alert" className="max-h-[30%] shrink-0 overflow-y-auto border-t bg-card px-5 pb-3 pt-2">
                    <MensagemDaBase grave>{recusa}</MensagemDaBase>
                </div>
            )}
            <RodapeAcoes
                resumo={
                    <p id={idDaFrase} role="status" className="text-pretty leading-5">
                        {fraseDe({ total, incompletos, enviando })}
                    </p>
                }
            >
                {/* `aria-disabled`, e não `disabled`: travados, os botões perderiam o foco. */}
                <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50"
                    aria-disabled={enviando || undefined}
                    onClick={() => !enviando && aoCancelar()}
                >
                    Cancelar
                </Button>
                <Button
                    ref={refImportar}
                    type="submit"
                    className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50"
                    aria-disabled={enviando || undefined}
                >
                    {enviando && <Loader2 aria-hidden="true" className="animate-spin" />}
                    {enviando ? "Importando" : "Importar"} {bases}
                </Button>
            </RodapeAcoes>
        </>
    );
}
