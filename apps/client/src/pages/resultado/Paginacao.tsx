import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inteiro } from "@/lib/formato";
import type { PaginaDeNotas } from "@/services/notasService";

type PaginacaoProps = {
    pagina: Pick<PaginaDeNotas, "page" | "pageSize" | "total" | "totalPages">;
    aoAndar: (passo: 1 | -1) => void;
};

export function Paginacao({ pagina: { page, pageSize, total, totalPages }, aoAndar }: PaginacaoProps) {
    const primeira = (page - 1) * pageSize + 1;
    const texto = `${inteiro(primeira)} a ${inteiro(Math.min(page * pageSize, total))} de ${inteiro(total)}`;
    // Na ponta, o botão continua aceitando o foco: um botão travado o perderia no meio das páginas.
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
            {totalPages > 1 && botao("Página anterior", -1, page <= 1, ChevronLeft)}
            <span aria-live="polite" className={totalPages > 1 ? undefined : "px-2"}>
                {total > 0 && texto}
            </span>
            {totalPages > 1 && botao("Próxima página", 1, page >= totalPages, ChevronRight)}
        </div>
    );
}
