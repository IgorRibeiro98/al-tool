import { Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { Coluna } from "@/services/notasService";
import type { Lado } from "./filtros";

const NOMES = { a: "Contábil", b: "Fiscal" } as const;

type MenuColunasProps = {
    /** Um lado, em rodada que não comparou as bases, ou os dois. */
    lados: Lado[];
    todas: Record<Lado, Coluna[]>;
    /** As que estão na tabela agora, por nome. */
    visiveis: Record<Lado, string[]>;
    cabem: number;
    aoMudar: (lado: Lado, nomes: string[]) => void;
};

/** Marcada é a coluna que está na tabela. Com o lado cheio, uma nova só entra no lugar de outra. */
export function MenuColunas({ lados, todas, visiveis, cabem, aoMudar }: MenuColunasProps) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="mt-0.5 h-8 shrink-0 px-2.5 data-[state=open]:bg-accent">
                    <Columns3 />
                    Colunas
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                aria-label="Colunas"
                className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto p-3 [scrollbar-width:thin]"
            >
                <div className={cn("grid", lados.length > 1 && "grid-cols-2")}>
                    {lados.map((lado, i) => (
                        <DropdownMenuGroup
                            key={lado}
                            aria-label={NOMES[lado]}
                            className={cn("w-52", i > 0 ? "border-l-2 border-foreground pl-2" : lados.length > 1 && "pr-2")}
                        >
                            <div className={cn("titulo border-b-[3px] border-foreground px-2 pb-1 text-[17px] leading-6", i > 0 && "-ml-2 pl-4")}>
                                {NOMES[lado]}
                            </div>
                            <div className="pt-1">
                                {todas[lado].map(({ nome, titulo }) => {
                                    const marcada = visiveis[lado].includes(nome);
                                    return (
                                        <DropdownMenuCheckboxItem
                                            key={nome}
                                            checked={marcada}
                                            disabled={!marcada && visiveis[lado].length >= cabem}
                                            onSelect={(e) => e.preventDefault()} // continua aberto, para marcar várias
                                            onCheckedChange={() =>
                                                aoMudar(
                                                    lado,
                                                    marcada ? visiveis[lado].filter((n) => n !== nome) : [...visiveis[lado], nome],
                                                )
                                            }
                                        >
                                            <span className="truncate" title={titulo}>
                                                {titulo}
                                            </span>
                                        </DropdownMenuCheckboxItem>
                                    );
                                })}
                            </div>
                        </DropdownMenuGroup>
                    ))}
                </div>
                <p className="px-2 pt-2 text-[13px] text-muted-foreground">
                    Nesta janela cabem {cabem}
                    {lados.length > 1 && " de cada lado"}.
                </p>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
