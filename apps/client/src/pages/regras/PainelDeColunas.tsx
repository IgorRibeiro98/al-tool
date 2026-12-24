import { useRef, useState, type ReactNode, type Ref } from "react";
import { Link } from "react-router-dom";
import { CampoDeFiltro } from "@/components/razonete/CampoDeFiltro";
import { ELO } from "@/components/razonete/estilo";
import { Checkbox } from "@/components/ui/checkbox";
import { useUmaParada } from "@/hooks/useUmaParada";
import { BASE_DO_LADO, NOME_DO_LADO, TIPO_DO_LADO } from "@/lib/bases";
import { contem } from "@/lib/texto";
import { cn } from "@/lib/utils";
import { SeletorBase } from "./CamposDaRegra";
import type { LadoDaChave } from "./useLadoDaChave";

/** Com menos que isto, a lista cabe inteira. */
const CABEM_SEM_BUSCA = 8;

type PainelDeColunasProps = {
    lado: LadoDaChave;
    subtipo: string;
    /** Na ordem da chave. */
    escolhidas: string[];
    aoMarcar: (coluna: string, marcada: boolean) => void;
    refPainel: Ref<HTMLDivElement>;
    /** O `id` do que há de errado com as colunas. */
    erradoPor?: string;
    children: ReactNode;
};

/** As colunas de uma base, para marcar as que formam a chave. A ordem delas se vê e se muda nas linhas de baixo. */
export function PainelDeColunas({ lado, subtipo, escolhidas, aoMarcar, refPainel, erradoPor, children }: PainelDeColunasProps) {
    const [busca, setBusca] = useState("");
    const campo = useRef<HTMLInputElement>(null);
    const nome = NOME_DO_LADO[lado.lado];
    const achadas = lado.opcoesDeColuna.filter(({ texto }) => contem(texto, busca));
    const { parada, fila } = useUmaParada(achadas.map((c) => c.valor), ["ArrowUp", "ArrowDown"]);
    return (
        <div ref={refPainel} tabIndex={-1} role="group" aria-label={`Escolher colunas, ${nome}`} aria-describedby={erradoPor} className="rounded outline-offset-4">
            {lado.nenhumaBase ? (
                <p>
                    Nenhuma {BASE_DO_LADO[lado.lado]} foi lida ainda. As colunas vêm de uma delas.{" "}
                    <Link to={`/bases/new?lado=${TIPO_DO_LADO[lado.lado]}`} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                        Importar {BASE_DO_LADO[lado.lado]}
                    </Link>
                </p>
            ) : (
                <SeletorBase
                    nome="Base das colunas"
                    lado={lado}
                    aoEscolher={lado.escolherBase}
                    recado={lado.semBaseDoSubtipo && `Nenhuma ${BASE_DO_LADO[lado.lado]} do subtipo ${subtipo} foi lida. Estas são de outros.`}
                />
            )}
            {lado.opcoesDeColuna.length >= CABEM_SEM_BUSCA && (
                // Enter aqui é de quem procura, e não de quem terminou a chave.
                <div className="mt-2" onKeyDown={(e) => e.key === "Enter" && e.target === campo.current && e.preventDefault()}>
                    <CampoDeFiltro refCampo={campo} rotulo="Achar coluna" valor={busca} aoMudar={setBusca} />
                </div>
            )}
            {lado.colunasChegando && <p className="mt-2 text-muted-foreground">Carregando</p>}
            {busca.trim() && achadas.length === 0 && (
                <p role="status" className="mt-2 [overflow-wrap:anywhere]">
                    Nenhuma coluna com “{busca.trim()}” no nome.
                </p>
            )}
            {/* `relative` prende aqui os campos escondidos do Radix, que são absolutos. */}
            <ul {...fila} aria-label={`Colunas da ${BASE_DO_LADO[lado.lado]}`} className="relative -mx-1.5 mt-2 max-h-[13.5rem] overflow-y-auto [scrollbar-width:thin]">
                {achadas.map(({ valor, texto }) => {
                    const lugar = escolhidas.indexOf(valor) + 1;
                    return (
                        <li key={valor}>
                            <label className="flex min-h-7 items-start gap-2 rounded px-1.5 py-1 hover:bg-muted">
                                <Checkbox
                                    {...parada(valor)}
                                    className="mt-0.5"
                                    aria-label={texto}
                                    aria-description={lugar ? `${lugar}ª` : undefined}
                                    checked={lugar > 0}
                                    onCheckedChange={(sim) => aoMarcar(valor, sim === true)}
                                />
                                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{texto}</span>
                                {lugar > 0 && <span className="shrink-0 font-semibold">{lugar}ª</span>}
                            </label>
                        </li>
                    );
                })}
            </ul>
            <div className="mt-1 flex flex-wrap gap-x-3">{children}</div>
        </div>
    );
}
