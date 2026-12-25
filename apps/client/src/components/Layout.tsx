import { Loader2 } from "lucide-react";
import { Suspense, useLayoutEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { BarraSuperior } from "@/components/BarraSuperior";
import { LeitorAutomatico } from "@/components/LeitorAutomatico";

export const CarregandoPagina = () => (
    <div className="flex items-center justify-center py-24 text-muted-foreground" role="status" aria-label="Carregando página">
        <Loader2 className="h-6 w-6 animate-spin" />
    </div>
);

/**
 * Põe a página aberta no topo e com o foco: o `main` é o mesmo em todas, guardaria a rolagem da anterior, e o
 * teclado só rola o que tem o foco. Fica depois da página e dentro do `Suspense` para agir quando ela aparece,
 * e não quando o código dela começa a carregar.
 */
function InicioDaPagina() {
    const { pathname } = useLocation();
    useLayoutEffect(() => {
        const main = document.querySelector("main");
        if (!main) return;
        main.scrollTop = 0;
        const ocupado = main.contains(document.activeElement) || document.querySelector("[role=dialog], [role=alertdialog]");
        if (!ocupado) main.focus({ preventScroll: true });
    }, [pathname]);
    return null;
}

/** A barra fixa em cima e, embaixo, a página. Quem rola é o `main`; a janela não rola nunca. */
export function Layout() {
    return (
        <div className="flex h-screen flex-col">
            <BarraSuperior />
            <LeitorAutomatico />
            {/* `relative` prende aqui os campos escondidos do Radix, que são absolutos e esticariam a janela. */}
            <main tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 overflow-auto outline-none">
                <Suspense fallback={<CarregandoPagina />}>
                    <Outlet />
                    <InicioDaPagina />
                </Suspense>
            </main>
        </div>
    );
}
