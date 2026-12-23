import { Loader2 } from "lucide-react";
import { Suspense, useLayoutEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { BarraSuperior } from "@/components/BarraSuperior";

export const CarregandoPagina = () => (
    <div className="flex items-center justify-center py-24 text-muted-foreground" role="status" aria-label="Carregando página">
        <Loader2 className="h-6 w-6 animate-spin" />
    </div>
);

/** A barra fixa em cima e, embaixo, a página. Quem rola é o `main`; a janela não rola nunca. */
export function Layout() {
    const { pathname } = useLocation();
    const main = useRef<HTMLElement>(null);

    // O `main` é o mesmo em todas as páginas e guardaria a rolagem da anterior.
    useLayoutEffect(() => {
        if (main.current) main.current.scrollTop = 0;
    }, [pathname]);

    return (
        <div className="flex h-screen flex-col">
            <BarraSuperior />
            {/* `relative` prende aqui os campos escondidos do Radix, que são absolutos e esticariam a janela. */}
            <main ref={main} tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 overflow-auto outline-none">
                <Suspense fallback={<CarregandoPagina />}>
                    <Outlet />
                </Suspense>
            </main>
        </div>
    );
}
