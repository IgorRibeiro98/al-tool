import { ChevronDown, Plus, TriangleAlert } from "lucide-react";
import { useId } from "react";
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Parada } from "@/hooks/useUmaParada";
import type { Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import type { ColunaNaTela } from "./planilha";
import type { Operacao } from "./useCopias";

/** Na fiscal, Inverter troca o sinal, para comparar com a contábil. Na contábil, ele repete o valor. */
const INVERTER = { a: "valor original", b: "valor com o sinal trocado" } as const satisfies Record<Lado, string>;
const OPERACOES = [
    ["ABS", "Criar cópia sem sinal"],
    ["INVERTER", "Criar cópia com sinal trocado"],
] as const satisfies ReadonlyArray<readonly [Operacao, string]>;

export type AcoesDaColuna = {
    escolherValor: (nome: string) => void;
    marcarDinheiro: (coluna: BaseColumn, sim: boolean) => void;
    copiar: (nome: string, op: Operacao) => void;
    copiando: (nome: string, op: Operacao) => boolean;
    /** Outra coluna de valor já está sendo criada. */
    trocandoValor: boolean;
};

type MenuColunaProps = {
    coluna: ColunaNaTela;
    lado: Lado;
    ehValor: boolean;
    acoes: AcoesDaColuna;
    parada: ReturnType<Parada>;
    /** `id` do que está acontecendo com a coluna, se houver. */
    descritaPor?: string;
    /** O motivo está na lista, embaixo do nome dela. */
    falhou: boolean;
    className?: string;
};

/** O cabeçalho da coluna, que abre tudo o que se pode fazer com ela. */
export function MenuColuna({ coluna: c, lado, ehValor, acoes, parada, descritaPor, falhou, className }: MenuColunaProps) {
    const idDaNota = useId();
    const { derivada } = c.coluna;
    return (
        // Modal, ele muda o estilo do corpo da página, e o navegador refaz o de cada uma das 10.000 células.
        <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
                <button
                    type="button"
                    {...parada}
                    aria-label={`Ações da coluna ${c.titulo}`}
                    aria-describedby={descritaPor}
                    className={cn(
                        "flex h-full min-h-[2.375rem] w-full items-center gap-1.5 px-3 py-1 text-left font-semibold leading-[1.3] -outline-offset-2 hover:bg-muted data-[state=open]:bg-muted",
                        c.aDireita && "justify-end text-right",
                        className,
                    )}
                >
                    {falhou && <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-marca-erro" />}
                    <span title={c.titulo} className="line-clamp-2 max-w-[15rem] [overflow-wrap:anywhere]">
                        {c.titulo}
                    </span>
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={c.aDireita ? "end" : "start"} className="w-[17rem]">
                {derivada ? (
                    <p id={idDaNota} className="px-2 pb-1.5 pt-1 text-[0.8125rem] leading-[1.4]">
                        Criada pelo app: {derivada === "ABS" ? "valor sem sinal" : INVERTER[lado]}.
                    </p>
                ) : (
                    <>
                        <DropdownMenuRadioGroup value={ehValor ? c.nome : ""} onValueChange={acoes.escolherValor}>
                            <DropdownMenuRadioItem value={c.nome} disabled={acoes.trocandoValor} aria-describedby={idDaNota}>
                                Coluna de valor da base
                            </DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                        <p id={idDaNota} className="pb-1.5 pl-8 pr-2 text-[0.8125rem] leading-[1.4] text-muted-foreground">
                            O app cria ABS (valor sem sinal) e Inverter ({INVERTER[lado]}).
                        </p>
                    </>
                )}
                <DropdownMenuCheckboxItem
                    checked={c.dinheiro}
                    onCheckedChange={(sim) => acoes.marcarDinheiro(c.coluna, sim)}
                    aria-describedby={derivada ? idDaNota : undefined}
                >
                    Mostrar como dinheiro
                </DropdownMenuCheckboxItem>
                {c.podeCopiar && (
                    <>
                        <DropdownMenuSeparator />
                        {OPERACOES.map(([op, rotulo]) => (
                            <DropdownMenuItem
                                key={op}
                                disabled={acoes.copiando(c.nome, op)}
                                onSelect={() => acoes.copiar(c.nome, op)}
                                className="gap-2"
                            >
                                <Plus className="size-4 shrink-0" />
                                {rotulo}
                            </DropdownMenuItem>
                        ))}
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
