import { useState, type DragEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type AreaTracejadaProps = {
    children: ReactNode;
    /** Faz da área um botão, que também atende ao teclado. */
    aoClicar?: () => void;
    aoSoltar?: (arquivos: File[]) => void;
};

const temArquivo = (e: DragEvent) => e.dataTransfer.types.includes("Files");

/** O lugar de algo que falta: clicar, ou soltar o arquivo ali. */
export function AreaTracejada({ children, aoClicar, aoSoltar }: AreaTracejadaProps) {
    const [sobre, setSobre] = useState(false);

    const aoPassar = (e: DragEvent) => {
        if (!temArquivo(e)) return;
        e.preventDefault(); // sem isto o navegador recusa o arquivo
        setSobre(true);
    };
    const soltar = aoSoltar && {
        onDragEnter: aoPassar,
        onDragOver: aoPassar,
        onDragLeave: (e: DragEvent) => {
            // Passar para um filho também dispara dragleave.
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobre(false);
        },
        onDrop: (e: DragEvent) => {
            if (!temArquivo(e)) return;
            e.preventDefault();
            setSobre(false);
            aoSoltar(Array.from(e.dataTransfer.files));
        },
    };

    const comum = {
        ...soltar,
        "data-sobre": sobre || undefined,
        className: cn(
            "flex min-h-12 w-full items-center justify-center gap-2 rounded-md border border-dashed border-linha p-2.5 text-center text-sm font-semibold",
            aoClicar && "transition-colors hover:border-foreground hover:bg-card",
            // O texto de apoio, em cinza, fica abaixo de 4,5:1 sobre este verde.
            "data-[sobre]:border-solid data-[sobre]:border-foreground data-[sobre]:bg-primary/15 [&[data-sobre]_*]:text-foreground",
        ),
    };
    return aoClicar ? (
        <button type="button" onClick={aoClicar} {...comum}>
            {children}
        </button>
    ) : (
        <div {...comum}>{children}</div>
    );
}
