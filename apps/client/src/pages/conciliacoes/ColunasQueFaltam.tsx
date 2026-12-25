import { Link } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";
import { enderecoDaRegra } from "../regras/tipos";
import { DE_NOVA_CONCILIACAO } from "../regras/volta";
import type { Falta } from "./faltas";
import { Problema } from "./Problema";
import { PASSOS } from "./textosDaNova";

/** As colunas que faltam numa base, com o caminho para cada regra que pede alguma delas. */
export function ColunasQueFaltam({ id, faltas, className }: { id?: string; faltas: Falta[]; className?: string }) {
    const pedem = PASSOS.flatMap(({ id: tipo, regra }) => {
        const achada = faltas.flatMap((f) => f.regras).find((r) => r.tipo === tipo);
        return achada ? [{ ...achada, regra }] : [];
    });
    return (
        <Problema id={id} className={className}>
            {faltas.map((f) => (
                <p key={f.mensagem}>{f.mensagem}</p>
            ))}
            {pedem.map(({ tipo, id: regraId, regra }) => (
                <Link
                    key={tipo}
                    to={enderecoDaRegra(tipo, regraId)}
                    state={DE_NOVA_CONCILIACAO}
                    className={cn(ELO, "mr-4 inline-flex min-h-7 items-center")}
                >
                    {pedem.length > 1 ? `Corrigir a regra de ${regra}` : "Corrigir as regras"}
                </Link>
            ))}
        </Problema>
    );
}
