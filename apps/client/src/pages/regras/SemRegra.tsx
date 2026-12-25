import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Button } from "@/components/ui/button";
import { comGenero, enderecoDaRegra, esteTipo, type Tipo } from "./tipos";
import { paraOutraRegra } from "./volta";

/** O que aparece no lugar da regra, quando não há uma para abrir. */
export function SemRegra({ titulo, children }: { titulo: string; children: ReactNode }) {
    return (
        <>
            <CabecalhoPagina titulo={titulo} />
            <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm leading-5">{children}</div>
        </>
    );
}

function Criar({ tipo }: { tipo: Tipo }) {
    const { state } = useLocation();
    return (
        <Button asChild className="mt-4 h-9 px-3 font-semibold">
            <Link to={enderecoDaRegra(tipo, "nova")} state={paraOutraRegra(state)}>
                Criar {tipo.oQue}
            </Link>
        </Button>
    );
}

export const Convite = ({ tipo }: { tipo: Tipo }) => (
    <SemRegra titulo={`Ainda não há ${tipo.oQue}`}>
        <p>{tipo.oQueFaz}</p>
        <Criar tipo={tipo} />
    </SemRegra>
);

export const NaoExiste = ({ tipo }: { tipo: Tipo }) => (
    <SemRegra titulo={`${esteTipo(tipo)} não existe mais`}>
        <p>
            Foi {comGenero(tipo, "excluíd")}, ou o endereço está errado. Escolha {comGenero(tipo, "outr")} na lista.
        </p>
        <Criar tipo={tipo} />
    </SemRegra>
);
