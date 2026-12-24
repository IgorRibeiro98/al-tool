import { inteiro } from "@/lib/formato";
import { rotuloPeriodos } from "@/lib/periodo";
import { cn } from "@/lib/utils";
import { descreverBases } from "../resultado/bases";
import { NOME } from "./estilo";

/** "10 e 11/2025". O que não é mês e ano aparece como foi digitado. */
function periodosDe(bases: BaseDoJob[]): string {
    const digitados = new Set(bases.flatMap((b) => (!b.periodoChave && b.periodo) || []));
    return [rotuloPeriodos(bases.flatMap((b) => b.periodoChave ?? [])), ...digitados].filter(Boolean).join(", ");
}

type LadoDaContaProps = {
    bases: BaseDoJob[];
    /** Sem ele, a soma do que as bases têm hoje. */
    linhas?: number;
    /** As bases foram unidas numa rodada. */
    juntas?: boolean;
};

/** A base, ou quantas são, com o período e o número de linhas. */
export function LadoDaConta({ bases, linhas, juntas }: LadoDaContaProps) {
    const contadas = bases.every((b) => b.linhas != null) ? bases.reduce((soma, b) => soma + b.linhas!, 0) : null;
    const total = linhas ?? contadas;
    const uma = bases.length === 1;
    return (
        <>
            <p
                title={uma ? bases[0].nome : descreverBases(bases).join("\n")}
                className={cn(NOME, "line-clamp-3")}
            >
                {uma ? bases[0].nome : `${bases.length} bases${juntas ? " juntas" : ""}`}
            </p>
            <p className="mt-0.5 leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                {[periodosDe(bases), total != null && `${inteiro(total)} ${total === 1 ? "linha" : "linhas"}`].filter(Boolean).join(", ")}
            </p>
        </>
    );
}
