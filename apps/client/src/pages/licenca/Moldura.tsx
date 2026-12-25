import type { ReactNode } from "react";

/** As telas de licença ficam fora do `Layout`: sem licença, não há para onde a barra levar. */
export function Moldura({ titulo, apoio, children }: { titulo: string; apoio: ReactNode; children: ReactNode }) {
    return (
        <main className="grid min-h-screen place-items-center p-6 text-sm">
            <div className="w-full max-w-[23.75rem]">
                {/* Ampliada dentro do recorte, como na barra: o arquivo tem uma borda clara em volta do leão. */}
                <span className="mb-5 block size-16 overflow-hidden rounded-[14px]">
                    <img src="/favicon.ico" alt="Rivaleon Labs" className="size-full scale-[1.16]" />
                </span>
                <h1 className="titulo text-balance text-[22px] leading-tight">{titulo}</h1>
                <div className="mt-1.5 leading-5 text-muted-foreground">{apoio}</div>
                {children}
            </div>
        </main>
    );
}
