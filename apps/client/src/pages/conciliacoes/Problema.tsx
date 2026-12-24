import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** O que impede de conciliar, junto de onde se resolve. */
export function Problema({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
    return (
        <div className={cn("flex gap-2.5 text-[13px] leading-5", className)}>
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-marca-erro" />
            <div id={id} className="min-w-0 [overflow-wrap:anywhere]">
                {children}
            </div>
        </div>
    );
}
