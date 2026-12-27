import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useDevolverFoco } from "@/hooks/useDevolverFoco";
import { cn } from "@/lib/utils";

type PainelLateralProps = {
    titulo: string;
    aberto: boolean;
    aoFechar: () => void;
    children: ReactNode;
    /** Ações, presas embaixo enquanto o conteúdo rola. */
    rodape?: ReactNode;
    /** Para o que tem os dois lados da conta. */
    largo?: boolean;
};

/** Para ler ou configurar algo sem perder a tela. Para confirmar o que não tem volta, use `DialogoConfirmar`. */
export function PainelLateral({ titulo, aberto, aoFechar, children, rodape, largo }: PainelLateralProps) {
    const foco = useDevolverFoco();
    return (
        <Sheet open={aberto} onOpenChange={(abre) => !abre && aoFechar()}>
            <SheetContent
                {...foco}
                aria-describedby={undefined}
                className={cn(
                    "flex w-[360px] flex-col gap-0 bg-card p-0 text-sm outline-none sm:max-w-none",
                    largo && "w-[560px] max-w-full sm:max-w-full",
                )}
            >
                <SheetTitle className="shrink-0 pb-3 pl-5 pr-14 pt-4 leading-6 [overflow-wrap:anywhere]">{titulo}</SheetTitle>
                {/* O espaço em cima é para a rolagem não cortar o contorno de foco do primeiro controle. */}
                <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-1">{children}</div>
                {rodape && <div className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3">{rodape}</div>}
            </SheetContent>
        </Sheet>
    );
}
