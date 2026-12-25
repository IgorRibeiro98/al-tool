import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { NOME } from "@/components/razonete/estilo";
import { RazoneteLinha } from "@/components/razonete/Razonete";
import { Button } from "@/components/ui/button";
import { useImportar } from "@/hooks/useImportar";
import { BASE_DO_LADO, LADOS, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { rotuloPeriodo } from "@/lib/periodo";
import { LadoDaConta } from "./LadoDaConta";

/** Um período que ainda não foi conciliado: o que falta, e o botão que resolve. */
export function LinhaPendencia({ pendencia }: { pendencia: Pendencia }) {
    const importar = useImportar();
    const periodo = rotuloPeriodo(pendencia.periodo);
    const falta = LADOS.find((l) => pendencia[l].length === 0);

    const lado = (l: Lado) =>
        l === falta ? (
            <AreaTracejada
                aoClicar={() => importar(TIPO_DO_LADO[l], { periodo })}
                aoSoltar={(arquivos) => importar(TIPO_DO_LADO[l], { periodo, arquivos })}
            >
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                Importar {periodo}
            </AreaTracejada>
        ) : (
            <LadoDaConta bases={pendencia[l].map((b) => ({ ...b, periodo, periodoChave: pendencia.periodo }))} />
        );
    // Bases marcadas juntas são unidas: com várias de um lado, a escolha é da pessoa.
    const marcadas = LADOS.flatMap((l) => (pendencia[l].length === 1 ? `${l}=${pendencia[l][0].id}` : [])).join("&");

    return (
        <RazoneteLinha
            className="[&>*]:py-3.5"
            esquerda={lado("a")}
            direita={<div className="text-right">{lado("b")}</div>}
            centro={
                <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                    {/* Com o texto ampliado, o botão desce em vez de espremer a frase. */}
                    <div className="min-w-0 flex-1 basis-40">
                        <h2 className={NOME}>
                            {falta ? `Falta a ${BASE_DO_LADO[falta]} de ${periodo}` : "Ainda não conciliado"}
                        </h2>
                        <p className="mt-0.5 leading-5 text-muted-foreground">
                            {falta ? "Importe o arquivo para conciliar este período." : "As bases dos dois lados já estão aqui."}
                        </p>
                    </div>
                    {!falta && (
                        <Button asChild variant="outline" className="h-8 shrink-0 px-3">
                            <Link to={`/conciliacoes/new${marcadas && `?${marcadas}`}`}>
                                Conciliar<span className="sr-only"> {periodo}</span>
                            </Link>
                        </Button>
                    )}
                </div>
            }
        />
    );
}
