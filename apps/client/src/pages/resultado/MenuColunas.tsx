import { Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import type { Coluna } from "@/services/notasService";
import { NOMES_DOS_LADOS } from "./filtros";

type MenuColunasProps = {
    /** Um lado, em rodada que não comparou as bases, ou os dois. */
    lados: Lado[];
    todas: Record<Lado, Coluna[]>;
    /** A escolha inteira, por nome. */
    marcadas: Record<Lado, string[]>;
    /** Das marcadas, as que não couberam na tabela. */
    semEspaco: Record<Lado, string[]>;
    aoTrocar: (lado: Lado, nome: string) => void;
};

/** Marcada é a coluna escolhida. A que não coube continua marcada, diz isso, e volta quando houver espaço. */
export function MenuColunas({ lados, todas, marcadas, semEspaco, aoTrocar }: MenuColunasProps) {
    const falta = lados.some((lado) => semEspaco[lado].length > 0);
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
                            aria-label={NOMES_DOS_LADOS[lado]}
                            className={cn("w-52", i > 0 ? "border-l-2 border-foreground pl-2" : lados.length > 1 && "pr-2")}
                        >
                            <div className={cn("titulo border-b-[3px] border-foreground px-2 pb-1 text-[17px] leading-6", i > 0 && "-ml-2 pl-4")}>
                                {NOMES_DOS_LADOS[lado]}
                            </div>
                            <div className="pt-1">
                                {todas[lado].map(({ nome, titulo }) => (
                                    <DropdownMenuCheckboxItem
                                        key={nome}
                                        className="group/item"
                                        checked={marcadas[lado].includes(nome)}
                                        onSelect={(e) => e.preventDefault()} // continua aberto, para marcar várias
                                        onCheckedChange={() => aoTrocar(lado, nome)}
                                    >
                                        <span className="truncate" title={titulo}>
                                            {titulo}
                                        </span>
                                        {semEspaco[lado].includes(nome) && (
                                            <span className="ml-auto shrink-0 whitespace-pre pl-2 text-[13px] text-muted-foreground group-data-[highlighted]/item:text-foreground">
                                                {" sem espaço"}
                                            </span>
                                        )}
                                    </DropdownMenuCheckboxItem>
                                ))}
                            </div>
                        </DropdownMenuGroup>
                    ))}
                </div>
                {falta && (
                    // `w-0`: quem dá a largura do menu são os grupos, e a frase quebra dentro dela.
                    <p className="w-0 min-w-full px-2 pt-2 text-[13px] text-muted-foreground">
                        As “sem espaço” voltam à tabela quando couberem.
                    </p>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
