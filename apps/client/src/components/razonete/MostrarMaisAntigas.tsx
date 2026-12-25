import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

type MostrarMaisAntigasProps = {
    /** Os que já estão na tela, na ordem. */
    itens: Array<{ id: number }>;
    /** O `id` do elemento de cada um que recebe o foco. */
    idDoNome: (id: number) => string;
    haMais: boolean;
    buscandoMais: boolean;
    maisFalhou: boolean;
    mostrarMais: () => Promise<boolean>;
};

/** O fim de uma lista que vem em partes. */
export function MostrarMaisAntigas({ itens, idDoNome, haMais, buscandoMais, maisFalhou, mostrarMais }: MostrarMaisAntigasProps) {
    // O botão desce, ou some na última página: o foco vai para a primeira linha que chegou.
    const ultima = useRef<number | null>(null);
    useEffect(() => {
        const nova = ultima.current && itens[itens.findIndex((i) => i.id === ultima.current) + 1];
        if (!nova) return;
        ultima.current = null;
        document.getElementById(idDoNome(nova.id))?.focus();
    }, [itens, idDoNome]);
    const mostrar = async () => {
        ultima.current = itens[itens.length - 1].id;
        if (!(await mostrarMais())) ultima.current = null;
    };

    if (!haMais) return null;
    return (
        <div className="flex flex-col items-center gap-2 pt-4">
            {maisFalhou && <p role="alert">Não foi possível mostrar as mais antigas. Tente de novo.</p>}
            <Button variant="outline" aria-disabled={buscandoMais} className="h-9 px-3" onClick={() => !buscandoMais && void mostrar()}>
                Mostrar mais antigas
            </Button>
        </div>
    );
}
