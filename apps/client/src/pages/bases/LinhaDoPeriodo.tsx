import { Plus } from "lucide-react";
import { Fragment, useId, type ReactNode } from "react";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { RazoneteLinha } from "@/components/razonete/Razonete";
import { useImportar } from "@/hooks/useImportar";
import { BASE_DO_LADO, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import type { Periodo } from "./agrupar";
import { COLUNAS } from "./colunas";

type LinhaDoPeriodoProps = { periodo: Periodo; celula: (base: Base, idDoPeriodo: string) => ReactNode };

/** Um período: as bases contábeis, o período na espinha e as fiscais. */
export function LinhaDoPeriodo({ periodo, celula }: LinhaDoPeriodoProps) {
    const importar = useImportar();
    const id = useId();
    const { rotulo } = periodo;

    const lado = (l: Lado) =>
        periodo.falta === l ? (
            <AreaTracejada
                aoClicar={() => importar(TIPO_DO_LADO[l], { periodo: rotulo })}
                aoSoltar={(arquivos) => importar(TIPO_DO_LADO[l], { periodo: rotulo, arquivos })}
            >
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                <span>
                    Importar {BASE_DO_LADO[l]}
                    <span className="sr-only"> de {rotulo}</span>
                </span>
            </AreaTracejada>
        ) : (
            periodo[l].length > 0 && <div className="space-y-3">{periodo[l].map((base) => celula(base, id))}</div>
        );

    return (
        <RazoneteLinha
            colunas={COLUNAS}
            className="[&>*]:py-2.5"
            esquerda={lado("a")}
            centro={
                <div className="grid h-full place-items-center text-center font-[650]">
                    <span
                        id={id}
                        className={cn("min-w-0 max-w-full leading-5", periodo.mes ? "whitespace-nowrap" : "text-balance [overflow-wrap:anywhere]")}
                    >
                        {/* "dezembro/2025" quebra depois da barra, e não no meio do ano. */}
                        {rotulo.split(/(?<=\/)/).map((parte, i) => (
                            <Fragment key={i}>
                                {i > 0 && !periodo.mes && <wbr />}
                                {parte}
                            </Fragment>
                        ))}
                    </span>
                </div>
            }
            direita={lado("b")}
        />
    );
}
