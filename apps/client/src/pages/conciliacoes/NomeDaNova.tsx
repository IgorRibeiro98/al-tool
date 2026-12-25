import { useId } from "react";
import { Input } from "@/components/ui/input";

type NomeDaNovaProps = {
    /** O que a pessoa escreveu; nulo enquanto o nome segue as bases. */
    escrito: string | null;
    sugerido: string;
    aoEscrever: (nome: string | null) => void;
};

export function NomeDaNova({ escrito, sugerido, aoEscrever }: NomeDaNovaProps) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className="mb-1 block font-semibold">
                Nome
            </label>
            <Input
                id={id}
                className="h-9"
                autoComplete="off"
                value={escrito ?? sugerido}
                title={escrito ?? sugerido}
                placeholder={sugerido || "Vem das bases marcadas"}
                onChange={(e) => aoEscrever(e.target.value)}
                // Vazio não vale como nome, mas só ao sair: o sugerido não pode voltar enquanto a pessoa apaga.
                onBlur={() => escrito != null && !escrito.trim() && aoEscrever(null)}
            />
        </div>
    );
}
