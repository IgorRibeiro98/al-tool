import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { nomeDaRegra } from "./escolhaInicial";
import { useGravandoNomes } from "./gravandoNomes";

const NENHUMA = "nenhuma";

type EscolhaDeRegraProps = {
    /** `id` do texto que dá nome ao campo. */
    rotulo: string;
    regras: Array<{ id: number; nome?: string | null }>;
    escolhida?: number;
    aoEscolher: (id?: number) => void;
    /** Oferece ficar sem: "Nenhum". */
    opcional?: boolean;
    desabilitada?: boolean;
    /** `id` do erro, quando falta escolher. */
    erro?: string;
};

export function EscolhaDeRegra({ rotulo, regras, escolhida, aoEscolher, opcional, desabilitada, erro }: EscolhaDeRegraProps) {
    const atual = regras.find((r) => r.id === escolhida);
    const travada = useGravandoNomes();
    const [aberta, setAberta] = useState(false);
    return (
        <Select
            open={aberta && !travada}
            onOpenChange={(abrir) => setAberta(abrir && !travada)}
            value={atual ? String(atual.id) : opcional ? NENHUMA : ""}
            // Quando a escolhida entra na lista junto com a escolha, o Radix avisa um valor vazio, que ninguém escolheu.
            onValueChange={(valor) => valor && aoEscolher(valor === NENHUMA ? undefined : Number(valor))}
            disabled={desabilitada}
        >
            <SelectTrigger
                className="h-9 text-left"
                aria-disabled={travada || undefined}
                aria-labelledby={rotulo}
                aria-describedby={erro}
                aria-invalid={!!erro}
                // O nome comprido é cortado no campo.
                title={atual && nomeDaRegra(atual)}
            >
                <SelectValue placeholder="Escolha a regra" />
            </SelectTrigger>
            <SelectContent className="max-w-[var(--radix-select-trigger-width)] [overflow-wrap:anywhere]">
                {regras.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                        {nomeDaRegra(r)}
                    </SelectItem>
                ))}
                {opcional && <SelectItem value={NENHUMA}>Nenhum</SelectItem>}
            </SelectContent>
        </Select>
    );
}
