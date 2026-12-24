import { FORMATOS } from "@/lib/arquivosAceitos";
import { cn } from "@/lib/utils";

/** O texto da área tracejada que recebe planilhas. `alto`: enquanto ela é a única coisa ali. */
export function ConviteParaSoltar({ children, alto }: { children: string; alto?: boolean }) {
    return (
        <span className={cn("grid content-center gap-1", alto ? "min-h-44" : "py-2")}>
            {children}{" "}
            <span className="text-balance text-[13px] font-normal leading-5 text-muted-foreground">ou clique para escolher. {FORMATOS}</span>
        </span>
    );
}
