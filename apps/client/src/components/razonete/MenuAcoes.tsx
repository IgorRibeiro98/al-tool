import { EllipsisVertical, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ItemMenu =
    | "separador"
    | { rotulo: string; icone: LucideIcon; aoEscolher: () => void; destrutivo?: boolean; desabilitado?: boolean };

/** Menu de três pontos. `rotulo` dá nome ao botão, que só tem o ícone. */
export function MenuAcoes({ rotulo, itens }: { rotulo: string; itens: ItemMenu[] }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={rotulo}>
                    <EllipsisVertical />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
                {itens.map((item, i) => {
                    if (item === "separador") return <DropdownMenuSeparator key={i} />;
                    const { rotulo: texto, icone: Icone, aoEscolher, destrutivo, desabilitado } = item;
                    return (
                        <DropdownMenuItem key={i} disabled={desabilitado} onSelect={() => aoEscolher()} className="gap-2.5">
                            <Icone className={cn("size-4 shrink-0", destrutivo && "text-marca-erro")} />
                            {texto}
                        </DropdownMenuItem>
                    );
                })}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
