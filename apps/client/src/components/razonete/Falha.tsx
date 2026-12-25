import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

/** O pedido falhou, e o que se pediu pode estar inteiro. */
export function Falha({ mensagem, aoTentar }: { mensagem?: string; aoTentar: () => void }) {
    const botao = useRef<HTMLButtonElement>(null);
    // Entrou no lugar de outra coisa, e o foco podia estar nela.
    useEffect(() => {
        if (document.activeElement === document.body) botao.current?.focus();
    }, []);
    return (
        <div>
            <p role="alert" className="max-w-[70ch] [overflow-wrap:anywhere]">
                {mensagem ? `O app respondeu: ${mensagem}` : "O app não respondeu. Veja se ele ainda está aberto e tente de novo."}
            </p>
            <Button
                ref={botao}
                variant="outline"
                className="mt-4 h-9 px-3"
                onClick={(e) => {
                    // O botão vai sumir: o foco espera o resultado na página.
                    e.currentTarget.closest("main")?.focus();
                    aoTentar();
                }}
            >
                Tentar de novo
            </Button>
        </div>
    );
}
