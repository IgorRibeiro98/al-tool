import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

type OpcaoProps = {
    nome: string;
    detalhe: string;
    marcada: boolean;
    aoMudar: (marcada: boolean) => void;
    desabilitada?: boolean;
    /** `id` de outros textos que explicam esta opção, como um erro logo abaixo dela. */
    explicadaPor?: string;
};

/** Uma escolha de marcar, com o nome, o detalhe embaixo e a área inteira clicável. */
export function Opcao({ nome, detalhe, marcada, aoMudar, desabilitada, explicadaPor }: OpcaoProps) {
    const id = useId();
    return (
        <label
            className={cn(
                "flex gap-2.5 rounded-md p-2.5 text-sm leading-5",
                marcada ? "bg-primary/[.13]" : !desabilitada && "hover:bg-muted",
                desabilitada && "opacity-60",
            )}
        >
            <Checkbox
                // A opção inteira já apaga: dois apagados somados sumiriam com a caixa.
                className="mt-0.5 disabled:opacity-100"
                aria-label={nome}
                aria-describedby={[id, explicadaPor].filter(Boolean).join(" ")}
                checked={marcada}
                disabled={desabilitada}
                onCheckedChange={(sim) => aoMudar(sim === true)}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="block font-semibold">{nome}</span>
                {/* Sem o cinza dos apoios: sobre o verde da marcada, ele fica abaixo de 4,5:1. */}
                <span id={id} className="block text-[13px]">
                    {detalhe}
                </span>
            </span>
        </label>
    );
}
