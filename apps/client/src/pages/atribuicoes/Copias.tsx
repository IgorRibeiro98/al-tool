import { useMemo } from "react";
import { ListaDesatualizada } from "@/components/razonete/FalhaDaLista";
import { MostrarMaisAntigas } from "@/components/razonete/MostrarMaisAntigas";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { cn } from "@/lib/utils";
import { PODE_SER_ANTIGO } from "../resultado/celulas";
import { LinhaAtribuicao, type Acoes } from "./LinhaAtribuicao";
import { NenhumaAtribuicao } from "./NenhumaAtribuicao";
import { idDoNome, nomesDe } from "./textos";
import type { useAtribuicoes } from "./useAtribuicoes";

/** O T: cada atribuição entre as duas bases, da mais nova para a mais antiga. */
export function Copias({ lista, acoes }: { lista: ReturnType<typeof useAtribuicoes>; acoes: Acoes }) {
    const { runs, estado } = lista;
    const nomes = useMemo(() => nomesDe(runs), [runs]);
    const carregando = estado === "carregando";
    return (
        <>
            {lista.desatualizada && <ListaDesatualizada aoTentar={lista.tentarDeNovo} />}
            <div role="table" aria-label="Atribuições" aria-busy={carregando}>
                <RazoneteCabecalho
                    className="sticky top-0 z-10 bg-background pt-1"
                    esquerda="Contábil"
                    centro="Cópia"
                    direita={<div className="text-right">Fiscal</div>}
                />
                {carregando && [0, 1, 2, 3].map((i) => <RazoneteLinha key={i} className="h-[70px]" />)}
                {estado === "nenhuma" && <NenhumaAtribuicao bases={lista.bases} />}
                {estado === "lista" && (
                    <div role="rowgroup" data-antigo={lista.trocando || undefined} className={cn(PODE_SER_ANTIGO)}>
                        {runs.map((run) => (
                            <LinhaAtribuicao key={run.id} run={run} nome={nomes.get(run.id)!} acoes={acoes} />
                        ))}
                    </div>
                )}
            </div>
            {estado === "lista" && !lista.trocando && <MostrarMaisAntigas itens={runs} idDoNome={idDoNome} {...lista.mais} />}
        </>
    );
}
