import { useId, type ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroupItem } from "@/components/ui/radio-group";
import type { Parada } from "@/hooks/useUmaParada";
import { cn } from "@/lib/utils";

type OpcaoProps = {
    nome: string;
    detalhe?: ReactNode;
    marcada: boolean;
    aoMudar: (marcada: boolean) => void;
    desabilitada?: boolean;
    /** Por ora, `aoMudar` não faz nada. Ao contrário da desabilitada, não perde o foco nem apaga. */
    travada?: boolean;
    /** `id` de outros textos que explicam esta opção, como um erro logo abaixo dela. */
    explicadaPor?: string;
    /** Numa lista comprida, que é uma parada só do Tab. */
    parada?: ReturnType<Parada>;
};

type MolduraProps = Pick<OpcaoProps, "nome" | "detalhe" | "marcada" | "desabilitada"> & { id: string; children: ReactNode };

function Moldura({ id, nome, detalhe, marcada, desabilitada, children }: MolduraProps) {
    return (
        <label
            className={cn(
                "flex gap-2.5 rounded-md p-2.5 text-sm leading-5",
                marcada ? "bg-primary/[.13]" : !desabilitada && "hover:bg-muted",
                desabilitada && "opacity-60",
            )}
        >
            {children}
            <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="block font-semibold">{nome}</span>
                {/* Sem o cinza dos apoios: sobre o verde da marcada, ele fica abaixo de 4,5:1. */}
                {detalhe && (
                    <span id={id} className="block text-[13px]">
                        {detalhe}
                    </span>
                )}
            </span>
        </label>
    );
}

/** Uma escolha de marcar, com o nome, o detalhe embaixo e a área inteira clicável. */
export function Opcao({ aoMudar, travada, explicadaPor, parada, ...moldura }: OpcaoProps) {
    const id = useId();
    const { nome, detalhe, marcada, desabilitada } = moldura;
    return (
        <Moldura id={id} {...moldura}>
            <Checkbox
                {...parada}
                // A opção inteira já apaga: dois apagados somados sumiriam com a caixa.
                className="mt-0.5 disabled:opacity-100"
                aria-label={nome}
                aria-describedby={[detalhe && id, explicadaPor].filter(Boolean).join(" ") || undefined}
                aria-disabled={travada || undefined}
                checked={marcada}
                disabled={desabilitada}
                onCheckedChange={(sim) => aoMudar(sim === true)}
            />
        </Moldura>
    );
}

/** O mesmo para uma escolha entre várias, dentro de um `RadioGroup`. */
export function OpcaoUnica({ valor, ...moldura }: Pick<OpcaoProps, "nome" | "detalhe" | "marcada"> & { valor: string }) {
    const id = useId();
    return (
        <Moldura id={id} {...moldura}>
            <RadioGroupItem
                value={valor}
                className={cn("mt-0.5 shrink-0", !moldura.marcada && "border-linha")}
                aria-label={moldura.nome}
                aria-describedby={moldura.detalhe ? id : undefined}
            />
        </Moldura>
    );
}
