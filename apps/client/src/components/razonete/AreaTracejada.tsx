import type { ReactNode, Ref } from "react";
import { useSoltar } from "@/hooks/useSoltar";
import { cn } from "@/lib/utils";

type AreaTracejadaProps = {
    children: ReactNode;
    /** Faz da área um botão, que também atende ao teclado. */
    aoClicar?: () => void;
    aoSoltar?: (arquivos: File[]) => void;
    /** O arquivo está sobre um lugar maior, que a área representa e que o recebe. */
    acesa?: boolean;
    /** Do botão. */
    refArea?: Ref<HTMLButtonElement>;
    /** `id` de outro texto que a explica. */
    explicadaPor?: string;
};

/** O lugar de algo que falta: clicar, ou soltar o arquivo ali. */
export function AreaTracejada({ children, aoClicar, aoSoltar, acesa, refArea, explicadaPor }: AreaTracejadaProps) {
    const { sobre, eventos } = useSoltar(aoSoltar);

    const comum = {
        ...eventos,
        "data-sobre": sobre || acesa || undefined,
        className: cn(
            "flex min-h-12 w-full items-center justify-center gap-2 rounded-md border border-dashed border-linha p-2.5 text-center text-sm font-semibold",
            aoClicar && "transition-colors enabled:hover:border-foreground enabled:hover:bg-card",
            // O texto de apoio, em cinza, fica abaixo de 4,5:1 sobre este verde.
            "data-[sobre]:border-solid data-[sobre]:border-foreground data-[sobre]:bg-primary/15 [&[data-sobre]_*]:text-foreground",
        ),
    };
    return aoClicar ? (
        <button ref={refArea} type="button" onClick={aoClicar} aria-describedby={explicadaPor} {...comum}>
            {children}
        </button>
    ) : (
        <div {...comum}>{children}</div>
    );
}
