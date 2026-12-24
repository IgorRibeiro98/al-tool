import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { mensagemDoErro, retry } from "@/hooks/useNotas";
import { getExportStatusLabel, isExportStatusActive, isExportStatusDone, isExportStatusFailed } from "@/lib/conciliacaoStatus";
import { downloadFromResponse } from "@/lib/download";
import {
    downloadConciliacaoFile,
    exportConciliacao,
    fetchExportStatus,
    type ExportSheet,
    type StatusDaExportacao,
} from "@/services/conciliacaoService";

const INTERVALO_MS = 2000;

/**
 * A exportação de uma conciliação. A pedida por `gerar` é baixada quando o arquivo fica pronto, uma vez, mesmo com o
 * painel fechado; aí quem diz como terminou é um aviso rápido. As outras, só por `baixar`.
 * `aberto`: o painel está na tela. Fechado, e sem nada pedido, ninguém consulta nada.
 */
export function useExportacao(id: number, titulo: string, aberto: boolean) {
    const cache = useQueryClient();
    const chave = ["conciliacoes", id, "exportacao"];
    /** Pedida aqui, e ainda não terminou. */
    const [pedida, setPedida] = useState(false);
    const naTela = useRef(aberto);
    naTela.current = aberto;

    const consulta = useQuery({
        queryKey: chave,
        queryFn: async () => (await fetchExportStatus(id)).data,
        enabled: aberto || pedida,
        staleTime: 0,
        refetchInterval: ({ state }) => (isExportStatusActive(state.data?.export_status) ? INTERVALO_MS : false),
        refetchIntervalInBackground: true, // com a janela minimizada, o ZIP continua sendo esperado
        retry,
    });

    const baixar = useMutation({
        mutationFn: async () => downloadFromResponse(await downloadConciliacaoFile(id)),
        onSuccess: (arquivo) => {
            if (!naTela.current) toast.success(`ZIP de ${titulo} baixado`, { description: arquivo });
        },
        onError: () => {
            if (naTela.current) return;
            toast.error(`Não foi possível baixar o ZIP de ${titulo}`, { description: "Abra Exportar e use Baixar o último." });
        },
    });

    const gerar = useMutation({
        mutationFn: (planilhas: ExportSheet[]) => exportConciliacao(id, planilhas),
        onSuccess: () => {
            // O que se sabia era da exportação anterior, que pode estar pronta: baixaria o ZIP dela. A consulta que
            // tiver saído antes do pedido é descartada pelo `invalidateQueries`.
            cache.setQueryData<StatusDaExportacao>(chave, (antes) => ({
                id,
                arquivo_exportado: antes?.arquivo_exportado ?? null,
                export_status: "PENDING",
                export_progress: 0,
                erro: null,
            }));
            setPedida(true);
            void cache.invalidateQueries({ queryKey: chave });
        },
    });

    const status = consulta.data;
    const { mutate: baixarAgora } = baixar;
    useEffect(() => {
        if (!pedida || isExportStatusActive(status?.export_status)) return;
        setPedida(false);
        if (isExportStatusDone(status?.export_status)) baixarAgora();
        else if (isExportStatusFailed(status?.export_status) && !naTela.current) {
            toast.error(`A exportação de ${titulo} falhou`, { description: status?.erro });
        }
    }, [pedida, status, baixarAgora, titulo]);

    const gerando = gerar.isPending || pedida || isExportStatusActive(status?.export_status);
    const falha = () => {
        const tente = "Tente de novo.";
        if (gerar.isError) return { oQue: "Não foi possível começar a exportação", motivo: mensagemDoErro(gerar.error) ?? tente };
        if (baixar.isError) return { oQue: "Não foi possível baixar o ZIP", motivo: "Se ele foi apagado, gere outro." };
        if (isExportStatusFailed(status?.export_status)) {
            return { oQue: "Não foi possível gerar o ZIP", motivo: status?.erro ?? tente };
        }
        if (consulta.isError && !status) return { oQue: "Não foi possível ver se já há um ZIP pronto", motivo: tente };
        return null;
    };
    return {
        /** O que está acontecendo agora; nulo quando dá para pedir outra. */
        andamento: gerando
            ? { texto: getExportStatusLabel(status?.export_status), porcento: Math.round(status?.export_progress ?? 0) }
            : baixar.isPending
              ? { texto: "Baixando o ZIP", porcento: 100 }
              : null,
        falha: gerando || baixar.isPending ? null : falha(),
        temZip: !!status?.arquivo_exportado,
        /** O nome do arquivo que acabou de ser baixado. */
        baixado: baixar.data ?? null,
        gerar: (planilhas: ExportSheet[]) => {
            baixar.reset();
            gerar.mutate(planilhas);
        },
        baixar: () => {
            gerar.reset();
            baixar.mutate();
        },
    };
}
