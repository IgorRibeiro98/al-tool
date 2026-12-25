import { Button } from "@/components/ui/button";
import { Aviso } from "./resultado/SemResultado";

/** No lugar do app inteiro, quando uma tela quebra ao ser desenhada. As duas saídas começam tudo de novo: o que a
 * quebrou pode estar na memória. */
export const PaginaQuebrada = () => (
    <main role="alert">
        <Aviso titulo="Esta página não abriu">
            <p>O app encontrou um erro ao mostrar esta página. Recarregue. Se acontecer de novo, volte para Conciliações.</p>
            <div className="mt-4 flex flex-wrap gap-2">
                <Button className="h-9 px-3" onClick={() => window.location.reload()}>
                    Recarregar
                </Button>
                <Button asChild variant="outline" className="h-9 px-3">
                    <a href="/">Ir para Conciliações</a>
                </Button>
            </div>
        </Aviso>
    </main>
);
