import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AtribuicaoRun } from "@/services/atribuicaoService";
import { baseQueFalta, DA_LISTA } from "./textos";
import type { useIniciar } from "./useIniciar";

type IniciarProps = {
    run: AtribuicaoRun;
    nome: string;
    inicio: ReturnType<typeof useIniciar>;
    verbo: string;
    /** Por que ela falhou. Com uma base excluída, não interessa mais: corrigir não adianta. */
    motivo?: string;
    /** O mesmo, como o banco de dados disse. */
    original?: string | null;
    /** Quem vai fazer outra sai da lista, e volta para ela. */
    daLista?: boolean;
    /** Nova atribuição entra no lugar desta tela, para a lista continuar a um passo de distância. */
    noLugar?: boolean;
    /** Em que pé ela está. */
    children: ReactNode;
};

/** Em que pé está a que não rodou, e o botão. Se uma base dela foi excluída, o caminho é fazer outra. */
export function Iniciar({ run, nome, inicio, verbo, motivo, original, daLista, noLugar, children }: IniciarProps) {
    const falta = baseQueFalta(run);
    const falha = inicio.falha(run.id);
    const iniciando = inicio.iniciando(run.id);
    if (falta) {
        return (
            <div className="mt-0.5">
                {children}
                <p className="mt-0.5 leading-5">{falta}, e esta cópia não pode mais rodar.</p>
                <Link to="/atribuicoes/new" replace={noLugar} state={daLista ? DA_LISTA : undefined} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                    Nova atribuição
                </Link>
            </div>
        );
    }
    return (
        <>
            <div className={cn("mt-0.5 flex flex-wrap justify-between gap-x-4 gap-y-2", motivo ? "items-end" : "items-center")}>
                {/* Com o texto ampliado, o botão desce em vez de espremer a frase. */}
                <div className="min-w-0 flex-1 basis-40">
                    {children}
                    {motivo && <p className="mt-0.5 whitespace-pre-line leading-5 [overflow-wrap:anywhere]">{motivo}</p>}
                    {original && (
                        <details className="text-[13px] leading-5">
                            <summary className="w-fit cursor-pointer py-1">Detalhe técnico</summary>
                            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{original}</p>
                        </details>
                    )}
                </div>
                <Button
                    variant="outline"
                    className="h-8 shrink-0 px-3"
                    aria-label={`${verbo} ${nome}`}
                    aria-disabled={iniciando}
                    onClick={(e) => void inicio.iniciar(run.id, e.currentTarget)}
                >
                    {verbo}
                </Button>
            </div>
            {falha && (
                <p role="alert" className="mt-1.5 leading-5 [overflow-wrap:anywhere]">
                    {falha}
                </p>
            )}
        </>
    );
}
