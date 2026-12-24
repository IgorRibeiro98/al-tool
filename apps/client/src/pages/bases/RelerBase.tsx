import { RefreshCw } from "lucide-react";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";

type RelerBaseProps = {
    /** O nome, com o que for preciso para não a confundir com outra. */
    nome: string;
    aberto: boolean;
    aoFechar: () => void;
    aoLer: () => void;
};

/** Só para a base que já tem dados: ler de novo refaz as colunas. Se o pedido não passa, quem diz é a linha dela. */
export function RelerBase({ nome, aberto, aoFechar, aoLer }: RelerBaseProps) {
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
                As colunas que você criou e as marcas de dinheiro desta base serão perdidas. A coluna de valor continua. Conciliações já
                feitas não mudam.
            </p>
        </DialogoConfirmar>
    );
}
