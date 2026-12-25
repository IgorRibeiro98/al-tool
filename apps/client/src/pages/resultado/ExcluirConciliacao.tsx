import { useLayoutEffect, useState } from "react";
import { toast } from "sonner";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";
import { useStatusDaExportacao } from "@/hooks/useExportacao";
import { mensagemDoErro } from "@/hooks/useNotas";
import { isExportStatusActive } from "@/lib/conciliacaoStatus";
import { inteiro } from "@/lib/formato";
import { deleteConciliacao } from "@/services/conciliacaoService";

type Props = {
    id: number;
    titulo: string;
    aberto: boolean;
    aoFechar: () => void;
    /** Ela não existe mais: sair da tela dela, ou atualizar a lista. O diálogo espera, e fecha. */
    aoExcluir: () => Promise<unknown> | void;
};

export function ExcluirConciliacao({ id, titulo, aberto, aoFechar, aoExcluir }: Props) {
    const [falha, setFalha] = useState("");
    const exportacao = useStatusDaExportacao(id, aberto).data;
    useLayoutEffect(() => {
        if (aberto) setFalha("");
    }, [aberto]);

    const excluir = async () => {
        setFalha("");
        let ficaram: number;
        try {
            ficaram = (await deleteConciliacao(id)).data.failedFiles ?? 0;
        } catch (erro) {
            const motivo = mensagemDoErro(erro);
            setFalha(motivo ? `Não foi possível excluir: ${motivo}` : "Não foi possível excluir. Tente de novo.");
            throw erro;
        }
        await aoExcluir();
        if (ficaram === 0) {
            toast.success("Conciliação excluída");
            return;
        }
        toast.warning("Conciliação excluída, mas sobraram arquivos", {
            description:
                (ficaram === 1
                    ? "1 arquivo não pôde ser apagado. Se estiver aberto em outro programa, feche"
                    : `${inteiro(ficaram)} arquivos não puderam ser apagados. Se estiverem abertos em outro programa, feche`) +
                " e use Apagar só os arquivos, em Preferências.",
        });
    };

    return (
        <DialogoConfirmar
            aberto={aberto}
            aoFechar={aoFechar}
            titulo={`Excluir ${titulo}?`}
            confirmar="Excluir conciliação"
            aoConfirmar={excluir}
        >
            <p>Apaga o resultado e o ZIP. Bases e regras continuam.</p>
            {isExportStatusActive(exportacao?.export_status) && (
                <p role="status" className="mt-2">
                    O ZIP que está sendo gerado precisa terminar antes.
                </p>
            )}
            {falha && (
                <p role="alert" className="mt-3 font-semibold [overflow-wrap:anywhere]">
                    {falha}
                </p>
            )}
        </DialogoConfirmar>
    );
}
