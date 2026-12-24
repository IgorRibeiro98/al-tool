import { useLayoutEffect, useState } from "react";
import { toast } from "sonner";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";
import { mensagemDoErro, naoExiste } from "@/hooks/useNotas";
import { BASE_DO_LADO, ladoDaBase, rotuloDaBase } from "@/lib/bases";
import { deleteRun, type AtribuicaoRun } from "@/services/atribuicaoService";

type ExcluirAtribuicaoProps = {
    run: AtribuicaoRun;
    /** O nome, com o que for preciso para não a confundir com outra. */
    nome: string;
    /** O XLSX dela está sendo gerado. */
    gerando: boolean;
    aberto: boolean;
    aoFechar: () => void;
    /** Ela não existe mais. O diálogo espera, e fecha. */
    aoExcluir: () => Promise<unknown>;
};

/** O que vai e o que fica. O que foi gravado na base só não está mais nela se ela foi lida de novo ou excluída. */
function oQueAcontece({ status, update_original_base, base_destino: destino }: AtribuicaoRun) {
    if (status !== "DONE") return "Apaga a atribuição. As bases e as chaves continuam como estão.";
    if (!update_original_base || !destino || destino.excluida || destino.relida) {
        return "Apaga o resultado e o XLSX. As bases continuam como estão.";
    }
    const base = `${BASE_DO_LADO[ladoDaBase(destino)]} ${rotuloDaBase(destino)}`;
    // Sem saber se ela foi lida antes ou depois da rodada, não se sabe se a cópia ainda está lá.
    return destino.relida === null
        ? `Apaga o resultado e o XLSX. A ${base} continua como está.`
        : `Apaga o resultado e o XLSX. O que foi copiado para a ${base} continua nela.`;
}

export function ExcluirAtribuicao({ run, nome, gerando, aberto, aoFechar, aoExcluir }: ExcluirAtribuicaoProps) {
    const [falha, setFalha] = useState("");
    useLayoutEffect(() => {
        if (aberto) setFalha("");
    }, [aberto]);

    const excluir = async () => {
        setFalha("");
        let ficaram = 0;
        try {
            ficaram = (await deleteRun(run.id)).data.failedFiles ?? 0;
        } catch (erro) {
            if (!naoExiste(erro)) {
                const motivo = mensagemDoErro(erro);
                setFalha(motivo ? `Não foi possível excluir: ${motivo}` : "Não foi possível excluir. Tente de novo.");
                throw erro;
            }
        }
        await aoExcluir();
        if (ficaram === 0) {
            toast.success("Atribuição excluída");
            return;
        }
        toast.warning("Atribuição excluída, mas o XLSX ficou", {
            description: "Se ele estiver aberto em outro programa, feche e use Apagar só os arquivos, em Preferências.",
        });
    };

    return (
        <DialogoConfirmar aberto={aberto} aoFechar={aoFechar} titulo={`Excluir ${nome}?`} confirmar="Excluir atribuição" aoConfirmar={excluir}>
            <p className="[overflow-wrap:anywhere]">{oQueAcontece(run)}</p>
            {gerando && (
                <p role="status" className="mt-2">
                    O XLSX que está sendo gerado precisa terminar antes.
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
