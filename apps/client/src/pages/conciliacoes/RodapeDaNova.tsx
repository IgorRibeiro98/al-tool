import { Link } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { RodapeAcoes } from "@/components/razonete/RodapeAcoes";
import { Button } from "@/components/ui/button";
import { Problema } from "./Problema";

/** Por que a API recusou o pedido. `incerto`: não se sabe se ela o atendeu. */
export type Recusa = { incerto: boolean; motivo: string; /** O que se tentava era gravar os nomes das colunas. */ dosNomes?: boolean };

type RodapeDaNovaProps = {
    frase: string;
    /** Quando não é coluna que falta. */
    recusa: Recusa | null;
    enviando: boolean;
    /** O que ainda se grava. Conciliar espera, e o rodapé diz por quê. */
    gravando: string | null;
};

const comeco = ({ incerto, dosNomes }: Recusa) => {
    if (dosNomes) return incerto ? "Não deu para saber se os nomes foram gravados." : "Os nomes não foram gravados.";
    return incerto ? "Não dá para saber se a conciliação começou." : "A conciliação não começou.";
};

export function RodapeDaNova({ frase, recusa, enviando, gravando }: RodapeDaNovaProps) {
    return (
        <>
            {recusa && (
                <div role="alert" className="shrink-0 border-t bg-card px-5 py-3">
                    <Problema className="text-sm">
                        <span className="font-semibold">{comeco(recusa)}</span> {recusa.motivo}
                        {recusa.incerto && !recusa.dosNomes && (
                            <>
                                {" Veja em "}
                                <Link to="/" className={ELO}>
                                    Conciliações
                                </Link>
                                {" ou tente de novo: a mesma conciliação não é criada duas vezes."}
                            </>
                        )}
                    </Problema>
                </div>
            )}
            <RodapeAcoes
                resumo={
                    <p role="status" className="text-pretty leading-5">
                        {(gravando ?? frase).split(/(\d[\d.]*\d|\d)/).map((parte, i) => (i % 2 ? <b key={i}>{parte}</b> : parte))}
                    </p>
                }
            >
                <Button asChild variant="ghost" className="h-9 px-3">
                    <Link to="/">Cancelar</Link>
                </Button>
                {/* Travado de verdade, ele perderia o foco no clique que o travou. */}
                <Button type="submit" aria-disabled={enviando || !!gravando} className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50">
                    Conciliar
                </Button>
            </RodapeAcoes>
        </>
    );
}
