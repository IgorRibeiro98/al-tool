import { Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import type { Recado } from "./usePedidos";

/** Na lista, embaixo do nome da coluna: o que está sendo feito nela, ou por que não deu certo. */
export function RecadoDaColuna({ recado: { tipo, texto, aoDispensar }, titulo }: { recado: Recado; titulo: string }) {
    const raiz = useRef<HTMLDivElement>(null);
    // A pessoa pediu pelo cabeçalho da planilha, e na lista a coluna pode estar longe do que se vê.
    useEffect(() => {
        raiz.current?.scrollIntoView({ block: "nearest" });
    }, [tipo]);

    if (tipo === "andamento") {
        return (
            <div ref={raiz} className="px-2 pb-1.5 pt-0.5">
                <BarraEmCurso />
                <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">{texto}</p>
            </div>
        );
    }
    const Icone = tipo === "falha" ? TriangleAlert : Info;
    return (
        <div ref={raiz} className="flex items-start gap-1.5 pb-1.5 pl-2 text-[13px] leading-[18px]">
            <Icone aria-hidden="true" className={tipo === "falha" ? "mt-0.5 size-3.5 shrink-0 text-marca-erro" : "mt-0.5 size-3.5 shrink-0"} />
            <p role={tipo === "falha" ? "alert" : undefined} className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {texto}
            </p>
            <button
                type="button"
                aria-label={`Dispensar o aviso da coluna ${titulo}`}
                onClick={(e) => {
                    // O botão vai sumir: o foco fica na coluna.
                    e.currentTarget.closest("li")?.querySelector<HTMLElement>("[data-parada]")?.focus();
                    aoDispensar?.();
                }}
                className="-mt-1 flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
                <X className="size-3.5" />
            </button>
        </div>
    );
}
