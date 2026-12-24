import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inteiro } from "@/lib/formato";
import type { PaginaDeNotas } from "@/services/notasService";

type PaginacaoProps = {
    pagina: Pick<PaginaDeNotas, "page" | "pageSize" | "total" | "totalPages">;
    /** A página para onde já se foi, mesmo que ela não tenha chegado: os botões partem dela. */
    atual: number;
    /** O que dizer a quem ouve a tela quando não há nota nenhuma. */
    vazio: string;
    aoAndar: (passo: 1 | -1) => void;
};

export function Paginacao({ pagina: { page, pageSize, total, totalPages }, atual, vazio, aoAndar }: PaginacaoProps) {
    const primeira = (page - 1) * pageSize + 1;
    const texto = `${inteiro(primeira)} a ${inteiro(Math.min(page * pageSize, total))} de ${inteiro(total)}`;
    // Na ponta, e com uma página só, o botão continua ali e aceitando o foco: sem ele, o foco se perderia.
    const botao = (rotulo: string, passo: 1 | -1, ponta: boolean, Icone: typeof ChevronLeft) => (
        <Button
            variant="ghost"
            size="icon"
            className="size-7 -outline-offset-2 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
            aria-label={rotulo}
            aria-disabled={ponta || undefined}
            onClick={() => !ponta && aoAndar(passo)}
        >
            <Icone />
        </Button>
    );
    return (
        <div className="flex h-full items-center gap-0.5 whitespace-nowrap">
            {botao("Página anterior", -1, atual <= 1, ChevronLeft)}
            <span aria-live="polite">{total > 0 ? texto : <span className="sr-only">{vazio}</span>}</span>
            {botao("Próxima página", 1, atual >= totalPages, ChevronRight)}
        </div>
    );
}
