import { Link } from "react-router-dom";
import { RodapeAcoes } from "@/components/razonete/RodapeAcoes";
import { Button } from "@/components/ui/button";
import { Problema } from "./Problema";

type RodapeDaNovaProps = {
    frase: string;
    /** Por que a API recusou o pedido, quando não é coluna que falta. */
    recusa: string | null;
    enviando: boolean;
};

export function RodapeDaNova({ frase, recusa, enviando }: RodapeDaNovaProps) {
    return (
        <>
            {recusa && (
                <div role="alert" className="shrink-0 border-t bg-card px-5 py-3">
                    <Problema className="text-sm">
                        <span className="font-semibold">A conciliação não começou.</span> {recusa}
                    </Problema>
                </div>
            )}
            <RodapeAcoes
                resumo={
                    <p role="status" className="text-pretty leading-5">
                        {frase.split(/(\d[\d.]*\d|\d)/).map((parte, i) => (i % 2 ? <b key={i}>{parte}</b> : parte))}
                    </p>
                }
            >
                <Button asChild variant="ghost" className="h-9 px-3">
                    <Link to="/">Cancelar</Link>
                </Button>
                {/* Travado de verdade, ele perderia o foco no clique que o travou. */}
                <Button type="submit" aria-disabled={enviando} className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50">
                    Conciliar
                </Button>
            </RodapeAcoes>
        </>
    );
}
