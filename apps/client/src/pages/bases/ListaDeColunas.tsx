import { useRef, useState } from "react";
import { CampoDeFiltro } from "@/components/razonete/CampoDeFiltro";
import { useUmaParada } from "@/hooks/useUmaParada";
import { contem } from "@/lib/texto";
import { cn } from "@/lib/utils";
import type { ColunaNaTela } from "./planilha";
import { RecadoDaColuna } from "./RecadoDaColuna";
import type { Recado } from "./usePedidos";

type ListaDeColunasProps = {
    colunas: ColunaNaTela[];
    recados: Recado[];
    /** O nome, no banco, da coluna de valor. */
    colunaDeValor: string | null | undefined;
    sugestoes: string[];
    /** Leva a planilha até a coluna. */
    aoIr: (nome: string) => void;
};

/** As colunas pelo nome, com a busca, o papel de cada uma e o que está acontecendo com ela. */
export function ListaDeColunas({ colunas, recados, colunaDeValor, sugestoes, aoIr }: ListaDeColunasProps) {
    const [busca, setBusca] = useState("");
    const campo = useRef<HTMLInputElement>(null);
    const achadas = colunas.filter(({ titulo }) => contem(titulo, busca));
    const { parada, fila } = useUmaParada(achadas.map((c) => c.nome), ["ArrowUp", "ArrowDown"]);

    const marcaDe = ({ nome, coluna }: ColunaNaTela) => {
        if (nome === colunaDeValor) return "valor";
        if (coluna.derivada) return "do app";
        return sugestoes.includes(nome) ? "sugestão" : null;
    };

    return (
        <aside aria-label="Colunas da base" className="flex min-h-0 flex-col border-r pl-3 pr-2.5 pt-3">
            <div
                className="pl-2"
                onKeyDown={(e) => {
                    if (e.key === "Enter" && e.target === campo.current && busca.trim() && achadas.length > 0) aoIr(achadas[0].nome);
                }}
            >
                <CampoDeFiltro refCampo={campo} rotulo="Achar coluna" valor={busca} aoMudar={setBusca} />
            </div>
            {achadas.length === 0 && (
                <p role="status" className="px-2 py-3 leading-5 [overflow-wrap:anywhere]">
                    Nenhuma coluna com “{busca.trim()}” no nome.
                </p>
            )}
            <ul {...fila} aria-label="Colunas" className="mt-2 min-h-0 flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]">
                {achadas.map((c) => {
                    const marca = marcaDe(c);
                    return (
                        <li key={c.nome} data-coluna={c.nome}>
                            <button
                                type="button"
                                {...parada(c.nome)}
                                onClick={() => aoIr(c.nome)}
                                className="flex min-h-[30px] w-full flex-wrap items-start gap-x-2 rounded-[5px] px-2 py-[5px] text-left leading-5 -outline-offset-2 hover:bg-muted"
                            >
                                {/* O nome fica com 6rem ou mais: se com a marca não dá, ela desce. */}
                                <span className="min-w-0 flex-[1_1_6rem] [overflow-wrap:anywhere]">{c.titulo}</span>
                                {marca && (
                                    <span
                                        className={cn(
                                            "shrink-0 whitespace-pre rounded px-[7px] text-xs font-semibold leading-5",
                                            marca === "valor" ? "bg-primary text-primary-foreground" : "bg-muted",
                                        )}
                                    >
                                        {marca}
                                    </span>
                                )}
                            </button>
                            {recados
                                .filter((r) => r.coluna === c.nome)
                                .map((r) => (
                                    <RecadoDaColuna key={r.chave} recado={r} titulo={c.titulo} />
                                ))}
                        </li>
                    );
                })}
            </ul>
        </aside>
    );
}
