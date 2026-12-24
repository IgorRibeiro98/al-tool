import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inteiro } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { PaginaDeNotas } from "@/services/notasService";

export type PaginacaoProps = {
    pagina: Pick<PaginaDeNotas, "page" | "pageSize" | "total" | "totalPages">;
    /**
     * A página para onde já se foi, mesmo que ela não tenha chegado: os botões partem dela. Nula enquanto se espera
     * outra lista: o fim que se conhece é o da que está na tela, e o passo poderia cair fora da nova.
     */
    atual: number | null;
    /** O que dizer a quem ouve a tela quando não há nota nenhuma. */
    vazio: string;
    aoIr: (pagina: number) => void;
};

export function Paginacao({ pagina: { page, pageSize, total, totalPages }, atual, vazio, aoIr }: PaginacaoProps) {
    const primeira = (page - 1) * pageSize + 1;
    const texto = `${inteiro(primeira)} a ${inteiro(Math.min(page * pageSize, total))} de ${inteiro(total)}`;
    // Sem página para onde ir, o botão continua ali e aceitando o foco: sem ele, o foco se perderia.
    const botao = (rotulo: string, passo: 1 | -1, Icone: typeof ChevronLeft) => {
        const destino = (atual ?? 0) + passo;
        const parado = atual === null || destino < 1 || destino > totalPages;
        return (
            <Button
                variant="ghost"
                size="icon"
                // Apaga o ícone, e não o botão: o contorno do foco continua inteiro.
                className={cn(
                    "size-7 -outline-offset-2 duration-[120ms] aria-disabled:cursor-default aria-disabled:text-foreground/40",
                    "aria-disabled:hover:bg-transparent aria-disabled:hover:text-foreground/40",
                )}
                aria-label={rotulo}
                aria-disabled={parado || undefined}
                onClick={() => !parado && aoIr(destino)}
            >
                <Icone />
            </Button>
        );
    };
    return (
        <div className="flex h-full items-center gap-0.5 whitespace-nowrap">
            {botao("Página anterior", -1, ChevronLeft)}
            <span aria-live="polite">{total > 0 ? texto : <span className="sr-only">{vazio}</span>}</span>
            {botao("Próxima página", 1, ChevronRight)}
        </div>
    );
}
