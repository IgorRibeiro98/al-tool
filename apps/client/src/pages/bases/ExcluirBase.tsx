import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useState } from "react";
import { toast } from "sonner";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";
import { basesQueryKey } from "@/hooks/useBases";
import { mensagemDoErro } from "@/hooks/useNotas";
import { deleteBase } from "@/services/baseService";

type ExcluirBaseProps = {
    id: number;
    /** O nome, com o que for preciso para não a confundir com outra. */
    nome: string;
    aberto: boolean;
    aoFechar: () => void;
    /** Assim que ela deixa de existir, para a tela dela sair antes de perguntar por ela de novo. */
    aoExcluir?: () => void;
};

export function ExcluirBase({ id, nome, aberto, aoFechar, aoExcluir }: ExcluirBaseProps) {
    const cache = useQueryClient();
    const [falha, setFalha] = useState("");
    useLayoutEffect(() => {
        if (aberto) setFalha("");
    }, [aberto]);

    const excluir = async () => {
        setFalha("");
        try {
            await deleteBase(id);
        } catch (erro) {
            const motivo = mensagemDoErro(erro);
            setFalha(motivo ? `Não foi possível excluir: ${motivo}` : "Não foi possível excluir. Tente de novo.");
            throw erro;
        }
        aoExcluir?.();
        cache.removeQueries({ queryKey: [...basesQueryKey, id] });
        // Os meses que falta conciliar mudam junto. O diálogo espera a lista: o foco vai para a base vizinha.
        await Promise.all([basesQueryKey, ["conciliacoes"]].map((queryKey) => cache.invalidateQueries({ queryKey })));
        toast.success("Base excluída");
    };

    return (
        <DialogoConfirmar aberto={aberto} aoFechar={aoFechar} titulo={`Excluir ${nome}?`} confirmar="Excluir base" aoConfirmar={excluir}>
            <p>Apaga a base e o arquivo guardado. Conciliações já feitas continuam abrindo.</p>
            {falha && (
                <p role="alert" className="mt-3 font-semibold [overflow-wrap:anywhere]">
                    {falha}
                </p>
            )}
        </DialogoConfirmar>
    );
}
