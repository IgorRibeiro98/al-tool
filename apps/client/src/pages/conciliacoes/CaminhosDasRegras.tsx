import { Link } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";
import { enderecoDaRegra } from "../regras/tipos";
import { DE_NOVA_CONCILIACAO } from "../regras/volta";
import type { RegraQuePede } from "./faltas";
import { PASSOS } from "./textosDaNova";

type CaminhosDasRegrasProps = {
    regras: RegraQuePede[];
    /** O texto do elo quando a regra é uma só. */
    sozinha: string;
};

/** Um elo para cada regra que pede alguma das colunas, na ordem da tela. */
export function CaminhosDasRegras({ regras, sozinha }: CaminhosDasRegrasProps) {
    const pedem = PASSOS.flatMap(({ id: tipo, regra }) => {
        const achada = regras.find((r) => r.tipo === tipo);
        return achada ? [{ ...achada, regra }] : [];
    });
    return pedem.map(({ tipo, id, regra }) => (
        <Link key={tipo} to={enderecoDaRegra(tipo, id)} state={DE_NOVA_CONCILIACAO} className={cn(ELO, "mr-4 inline-flex min-h-7 items-center")}>
            {pedem.length > 1 ? `Corrigir a regra de ${regra}` : sozinha}
        </Link>
    ));
}
