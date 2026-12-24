import { RefreshCw } from "lucide-react";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";
import { useBasesQuery } from "@/hooks/useBases";
import { rotuloDaBase } from "@/lib/bases";

type RelerBaseProps = {
    id: number;
    /** O nome, com o que for preciso para não a confundir com outra. */
    nome: string;
    aberto: boolean;
    aoFechar: () => void;
    aoLer: () => void;
};

/** Só para a base que já tem dados: ler de novo refaz as colunas. Se o pedido não passa, quem diz é a linha dela. */
export function RelerBase({ id, nome, aberto, aoFechar, aoLer }: RelerBaseProps) {
    const { data: bases } = useBasesQuery();
    const daBase = bases?.find((b) => b.id === id)?.reference_base_id;
    const referencia = bases?.find((b) => b.id === daBase);
    return (
        <DialogoConfirmar
            aberto={aberto}
            aoFechar={aoFechar}
            titulo={`Ler ${nome} de novo?`}
            confirmar="Ler de novo"
            icone={RefreshCw}
            tom="neutro"
            manter="Manter como está"
            aoConfirmar={aoLer}
        >
            <p>
                {referencia
                    ? `As colunas que você criou nesta base serão perdidas, e as marcas de dinheiro voltam a ser as de ${rotuloDaBase(referencia)}.`
                    : "As colunas que você criou e as marcas de dinheiro desta base serão perdidas."}{" "}
                A coluna de valor continua. Conciliações já feitas não mudam.
            </p>
        </DialogoConfirmar>
    );
}
