import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Falha } from "@/components/razonete/Falha";
import { Button } from "@/components/ui/button";
import { LER, LER_DE_NOVO, type Leitura } from "./leitura";

/** O que aparece no lugar da planilha, quando ainda não há ou não vai haver uma. */
function Corpo({ children }: { children: ReactNode }) {
    return <div className="border-t px-5 pt-4">{children}</div>;
}

export function NaoExiste() {
    // Entrou no lugar da tela, e o foco podia estar nela.
    useEffect(() => {
        if (document.activeElement === document.body) document.querySelector("main")?.focus();
    }, []);
    return (
        <>
            <CabecalhoPagina titulo="Esta base não existe mais" />
            <Corpo>
                <p>Ela foi excluída, ou o endereço está errado. Conciliações já feitas continuam abrindo.</p>
                <Button asChild variant="outline" className="mt-4 h-9 px-3">
                    <Link to="/bases">Ir para Bases</Link>
                </Button>
            </Corpo>
        </>
    );
}

export function NaoAbriu(props: Parameters<typeof Falha>[0]) {
    return (
        <>
            <CabecalhoPagina titulo="Não foi possível abrir a base" />
            <Corpo>
                <Falha {...props} />
            </Corpo>
        </>
    );
}

export function PlanilhaNaoAbriu(props: Parameters<typeof Falha>[0]) {
    return (
        <Corpo>
            <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível abrir a planilha</h2>
            <Falha {...props} />
        </Corpo>
    );
}

type SemPlanilhaProps = {
    leitura: Exclude<Leitura, "lida" | "releitura">;
    /** Por que a leitura falhou, inteiro. */
    motivo?: string | null;
    aoLer: () => void;
};

/** O arquivo ainda não virou planilha: em que ponto está, e o que resolve. */
export function SemPlanilha({ leitura, motivo, aoLer }: SemPlanilhaProps) {
    if (leitura === "fila" || leitura === "lendo") {
        return (
            <Corpo>
                {leitura === "lendo" && (
                    <div className="mb-2 max-w-[260px]">
                        <BarraEmCurso />
                    </div>
                )}
                <p role="status" className="font-semibold leading-5">
                    {leitura === "lendo" ? "Lendo o arquivo" : "Na fila para ler"}
                </p>
                <p className="mt-1 leading-5 text-muted-foreground">A planilha aparece aqui quando a leitura terminar.</p>
            </Corpo>
        );
    }
    const falhou = leitura === "falhou";
    return (
        <Corpo>
            {falhou ? (
                <div role="alert">
                    <h2 className="titulo text-[17px] leading-6">A leitura do arquivo falhou</h2>
                    {motivo && <p className="mt-1 max-w-[70ch] whitespace-pre-line leading-5 [overflow-wrap:anywhere]">{motivo}</p>}
                </div>
            ) : (
                <p className="leading-5">Este arquivo ainda não foi lido.</p>
            )}
            <Button
                className="mt-4 h-9 px-3"
                onClick={(e) => {
                    e.currentTarget.closest("main")?.focus(); // o botão vai sumir
                    aoLer();
                }}
            >
                {falhou ? LER_DE_NOVO : LER}
            </Button>
        </Corpo>
    );
}
