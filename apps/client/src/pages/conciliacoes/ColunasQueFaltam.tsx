import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { ELO } from "./estilo";
import type { Falta } from "./faltas";
import { Problema } from "./Problema";

/** As colunas que faltam numa base, com o caminho para a regra de cada uma. */
export function ColunasQueFaltam({ id, faltas, className }: { id?: string; faltas: Falta[]; className?: string }) {
    const tipos = [...new Set(faltas.map((f) => f.tipo))];
    return (
        <Problema id={id} className={className}>
            {tipos.map((tipo) => {
                const doTipo = faltas.filter((f) => f.tipo === tipo);
                return (
                    <div key={tipo} className="[&+&]:mt-2">
                        {doTipo.map((f) => (
                            <p key={f.mensagem}>{f.mensagem}</p>
                        ))}
                        <Link to={`/configs/${tipo}/${doTipo[0].regraId}`} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                            Corrigir as regras
                        </Link>
                    </div>
                );
            })}
        </Problema>
    );
}
