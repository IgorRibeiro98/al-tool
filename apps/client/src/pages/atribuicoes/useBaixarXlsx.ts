import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { explicarFalha } from "@/hooks/useNotas";
import { isExportStatusActive, isExportStatusDone } from "@/lib/conciliacaoStatus";
import { downloadFromResponse } from "@/lib/download";
import { downloadExportFile, getExportStatus, getRun, type AtribuicaoRun } from "@/services/atribuicaoService";

const INTERVALO_MS = 2000;
const NAO_BAIXOU = "Não foi possível baixar o XLSX";

type Andamento = "Gerando o XLSX" | "Baixando o XLSX";

/** Pede o XLSX, espera se ele precisa ser gerado e baixa uma vez. Quem sai da tela não o recebe depois. */
export function useBaixarXlsx(atualizar: () => Promise<unknown>) {
    const emCurso = useRef(new Set<number>());
    const [andamentos, setAndamentos] = useState<Record<number, Andamento | undefined>>({});
    const [falhas, setFalhas] = useState<Record<number, string | undefined>>({});

    const naTela = useRef(true);
    const esperas = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => {
        const { current: marcadas } = esperas;
        naTela.current = true;
        return () => {
            naTela.current = false;
            marcadas.forEach(clearTimeout);
        };
    }, []);
    const esperar = () =>
        new Promise<void>((ok) => {
            const espera = setTimeout(() => {
                esperas.current.delete(espera);
                ok();
            }, INTERVALO_MS);
            esperas.current.add(espera);
        });

    /** Nulo se o arquivo está pronto; senão, por que não ficou. */
    const gerar = async (id: number): Promise<string | null> => {
        if ((await getExportStatus(id)).data.status === "ready") return null;
        if (!naTela.current) return null;
        void atualizar();
        for (;;) {
            await esperar();
            const { export_status, export_erro } = (await getRun(id)).data;
            if (!naTela.current) return null;
            if (isExportStatusActive(export_status)) continue;
            if (isExportStatusDone(export_status)) return null;
            return export_erro ? `${NAO_BAIXOU}: ${export_erro}` : `${NAO_BAIXOU}. Tente de novo.`;
        }
    };

    const baixar = async (id: number, nome: string) => {
        if (emCurso.current.has(id)) return;
        emCurso.current.add(id);
        setFalhas((antes) => ({ ...antes, [id]: undefined }));
        setAndamentos((antes) => ({ ...antes, [id]: "Gerando o XLSX" }));
        let falha: string | null;
        try {
            falha = await gerar(id);
            if (!naTela.current) return;
            if (!falha) {
                setAndamentos((antes) => ({ ...antes, [id]: "Baixando o XLSX" }));
                const arquivo = downloadFromResponse(await downloadExportFile(id), `atribuicao_${id}.xlsx`);
                if (arquivo) toast.success(`XLSX de ${nome} baixado`, { description: arquivo });
                else falha = `${NAO_BAIXOU}. Tente de novo.`;
            }
        } catch (erro) {
            console.error("Baixar o XLSX da atribuição falhou", erro);
            falha = explicarFalha(NAO_BAIXOU, erro);
        }
        // Se ela foi excluída em outra janela, a linha sai, e a falha não aparece.
        await atualizar();
        setFalhas((antes) => ({ ...antes, [id]: falha ?? undefined }));
        setAndamentos((antes) => ({ ...antes, [id]: undefined }));
        emCurso.current.delete(id);
    };

    return { baixar, andamento: (id: number) => andamentos[id], falha: (id: number) => falhas[id] };
}

/** O que está sendo feito com o XLSX dela, daqui ou de outra janela. */
export const gerandoXlsx = (run: AtribuicaoRun, xlsx: ReturnType<typeof useBaixarXlsx>) =>
    xlsx.andamento(run.id) ?? (isExportStatusActive(run.export_status) ? "Gerando o XLSX" : undefined);
