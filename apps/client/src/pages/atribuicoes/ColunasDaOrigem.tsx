import { X } from "lucide-react";
import { useRef, useState } from "react";
import { CampoDeFiltro } from "@/components/razonete/CampoDeFiltro";
import { ficha } from "@/components/razonete/estilo";
import { Opcao } from "@/components/razonete/Opcao";
import { useUmaParada } from "@/hooks/useUmaParada";
import { NOME_DO_LADO, type Lado } from "@/lib/bases";
import { contem } from "@/lib/texto";
import { cn } from "@/lib/utils";
import { Problema } from "../conciliacoes/Problema";
import type { Coluna } from "./escolhaDaCopia";

/** Com mais que isto, procurar é mais rápido que rolar, e a escolhida pode estar fora da vista. */
const CABEM_SEM_BUSCA = 12;

type ColunasDaOrigemProps = {
    destino: Lado;
    /** As que se podem copiar, na ordem da planilha. */
    colunas: Coluna[];
    escolhidas: Coluna[];
    /** O título de cada uma que o destino tem, pelo nome interno, se já se sabe. */
    noDestino: Map<string, string> | undefined;
    aoMarcar: (coluna: Coluna, marcada: boolean) => void;
    problema?: string;
    /** O que há a dizer sobre as que não aparecem ou saíram. */
    recados: string[];
};

/** As colunas que podem ir para o outro lado. */
export function ColunasDaOrigem({ destino, colunas, escolhidas, noDestino, aoMarcar, problema, recados }: ColunasDaOrigemProps) {
    const [busca, setBusca] = useState("");
    const campo = useRef<HTMLInputElement>(null);
    const fichas = useRef<HTMLUListElement>(null);
    const muitas = colunas.length > CABEM_SEM_BUSCA;
    const naTela = muitas && busca.trim() ? colunas.filter((c) => contem(c.titulo, busca)) : colunas;
    const { parada, fila } = useUmaParada(naTela.map((c) => c.nome), ["ArrowUp", "ArrowDown"]);

    const tirar = (coluna: Coluna, lugar: number) => {
        const botoes = [...fichas.current!.querySelectorAll("button")];
        (botoes[lugar + 1] ?? botoes[lugar - 1] ?? campo.current)?.focus(); // este vai sumir
        aoMarcar(coluna, false);
    };

    const jaExiste = ({ nome, titulo }: Coluna) => {
        const la = noDestino?.get(nome);
        return la && `Já existe na ${NOME_DO_LADO[destino]}${la === titulo ? "" : `, com o título ${la}`}`;
    };

    return (
        <div data-problema={problema && ""} className="mt-2 flex min-h-0 flex-1 flex-col">
            {muitas && (
                <div className="shrink-0 pb-2">
                    {escolhidas.length > 0 && (
                        <ul ref={fichas} aria-label="Colunas escolhidas" className="relative mb-2 flex max-h-24 flex-wrap gap-1 overflow-y-auto p-0.5">
                            {escolhidas.map((c, i) => (
                                <li key={c.nome} className="min-w-0">
                                    <button
                                        type="button"
                                        aria-label={`Tirar ${c.titulo}`}
                                        onClick={() => tirar(c, i)}
                                        className={cn(ficha(), "flex min-h-7 items-center gap-1 text-left hover:bg-secondary")}
                                    >
                                        {c.titulo}
                                        <X aria-hidden="true" className="size-3.5 shrink-0" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {/* Enter aqui é de quem procura, e não de quem terminou. */}
                    <div onKeyDown={(e) => e.key === "Enter" && e.target === campo.current && e.preventDefault()}>
                        <CampoDeFiltro rotulo="Procurar coluna" valor={busca} aoMudar={setBusca} refCampo={campo} />
                    </div>
                </div>
            )}
            {problema && <Problema className="shrink-0 px-2.5 pb-2 font-semibold">{problema}</Problema>}
            {recados.map((texto) => (
                <p key={texto} className="shrink-0 px-2.5 pb-2 text-[13px] leading-5 [overflow-wrap:anywhere]">
                    {texto}
                </p>
            ))}
            {/* `relative`: os campos escondidos do Radix são absolutos, e fora daqui esticariam a página. */}
            <div
                role="group"
                aria-label="Colunas a copiar"
                {...(muitas && fila)}
                className={cn("relative space-y-0.5", muitas && "min-h-40 flex-1 overflow-y-auto")}
            >
                {naTela.map((c) => (
                    <Opcao
                        key={c.nome}
                        nome={c.titulo}
                        detalhe={jaExiste(c)}
                        marcada={escolhidas.some((e) => e.nome === c.nome)}
                        aoMudar={(sim) => aoMarcar(c, sim)}
                        parada={muitas ? parada(c.nome) : undefined}
                    />
                ))}
                {naTela.length === 0 && (
                    <p role="status" className="px-2.5 py-2 leading-5 [overflow-wrap:anywhere]">
                        {busca.trim() ? `Nenhuma coluna com “${busca.trim()}”.` : "Esta base não tem colunas para copiar."}
                    </p>
                )}
            </div>
        </div>
    );
}
