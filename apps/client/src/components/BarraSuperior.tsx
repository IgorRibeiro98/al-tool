import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Preferencias } from "./Preferencias";

/** `secoes`: a primeira parte dos endereços que pertencem à área. */
const AREAS = [
    { nome: "Conciliações", para: "/", secoes: ["", "conciliacoes"] },
    { nome: "Bases", para: "/bases", secoes: ["bases"] },
    { nome: "Atribuições", para: "/atribuicoes", secoes: ["atribuicoes"] },
    { nome: "Regras", para: "/regras", secoes: ["regras", "configs"] },
];

const ID_VAGA = "vaga-da-barra";

export function BarraSuperior() {
    const secao = useLocation().pathname.split("/")[1];
    return (
        <header className="flex h-[50px] shrink-0 gap-1 border-b bg-sidebar px-4">
            {/* Ampliada dentro do recorte: o arquivo tem uma borda clara com filetes pretos em volta do leão. */}
            <span className="mr-3 size-7 self-center overflow-hidden rounded-md">
                <img src="/favicon.ico" alt="Rivaleon Labs" className="size-full scale-[1.16]" />
            </span>
            <nav aria-label="Principal" className="flex">
                {AREAS.map(({ nome, para, secoes }) => {
                    const atual = secoes.includes(secao);
                    return (
                        <Link
                            key={para}
                            to={para}
                            aria-current={atual ? "page" : undefined}
                            className={cn(
                                "relative flex items-center px-3 font-[550] -outline-offset-2 transition-colors",
                                atual
                                    ? "after:absolute after:inset-x-3 after:-bottom-px after:h-[3px] after:bg-primary"
                                    : "text-muted-foreground hover:text-foreground",
                            )}
                        >
                            {nome}
                        </Link>
                    );
                })}
            </nav>
            <div id={ID_VAGA} className="ml-auto flex items-center" />
            <Preferencias />
        </header>
    );
}

/** Põe na barra, ao lado de Preferências, o que é da página aberta: a busca. */
export function NaBarra({ children }: { children: ReactNode }) {
    const [vaga, setVaga] = useState<HTMLElement | null>(null);
    // A barra pode entrar na tela junto com a página: só dá para procurar a vaga depois de montar.
    useLayoutEffect(() => setVaga(document.getElementById(ID_VAGA)), []);
    return vaga && createPortal(children, vaga);
}
