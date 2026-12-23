import { useCallback, useEffect, useRef, useState } from "react";
import type { FC } from 'react';
import { useNavigate } from "react-router-dom";
import { Plus, Eye, Trash } from "lucide-react";
import { toast } from "sonner";
import { isAxiosError } from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import PageSkeletonWrapper from "@/components/PageSkeletonWrapper";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusChip } from "@/components/StatusChip";
import ConfirmDeleteDialog from "@/components/ConfirmDeleteDialog";
import {
    getExportStatusLabel,
    getJobStatusMeta,
    getPipelineStageInfo,
    isExportStatusActive,
    isExportStatusFailed,
    shouldPollJob,
} from "@/lib/conciliacaoStatus";
import { downloadFromResponse } from '@/lib/download';
import {
    deleteConciliacao,
    exportConciliacao,
    fetchConciliacoes,
    downloadConciliacaoFile,
} from "@/services/conciliacaoService";
import { etapasLabel } from '@/lib/etapas';

const POLL_INTERVAL_MS = 5000;

const conciliacoesQueryKey = ['conciliacoes'] as const;

const isJobExporting = (job?: JobConciliacao | null) => {
    if (!job) return false;
    // Um re-export mantém o arquivo antigo em `arquivo_exportado`; o que vale é o status ativo.
    return isExportStatusActive(job.export_status);
};

function formatDateOrDash(date?: string | null) {
    if (!date) return '-';
    try {
        return new Date(date).toLocaleDateString('pt-BR');
    } catch {
        return '-';
    }
}

type JobRowProps = {
    job: JobConciliacao;
    onExport: (id: number) => void;
    onDownload: (id: number) => void;
    onView: (id: number) => void;
    onRequestDelete: (id: number) => void;
};

const clamp = (v: number, min = 0, max = 100) => Math.max(min, Math.min(max, v));

const JobRow: FC<JobRowProps> = ({ job, onExport, onDownload, onView, onRequestDelete }) => {
    const statusMeta = getJobStatusMeta(job);
    const pipelineInfo = getPipelineStageInfo(job);
    const isProcessing = shouldPollJob(job);
    const progressWidth = clamp(typeof pipelineInfo.progress === 'number' ? pipelineInfo.progress : (isProcessing ? 15 : 0), 8, 100);

    return (
        <div
            key={job.id}
            className="flex flex-col gap-4 rounded-lg border p-4 transition-colors hover:bg-muted/50 xl:flex-row xl:items-center xl:justify-between"
        >
            <div className="flex-1 space-y-1">
                <p className="font-medium">{job.nome ?? `Job ${job.id}`}</p>
                <div className="text-sm text-muted-foreground flex flex-wrap gap-x-2 gap-y-1">
                    <span>Etapas: {etapasLabel(job.etapas)}</span>
                    {job.config_conciliacao_id && (
                        <>
                            <span>•</span>
                            <span>Config: #{job.config_conciliacao_id}</span>
                        </>
                    )}
                    <span>•</span>
                    <span>Estorno: {job.config_estorno_nome ?? (job.config_estorno_id ? `#${job.config_estorno_id}` : 'Nenhum')}</span>
                    <span>•</span>
                    <span>Cancelamento: {job.config_cancelamento_nome ?? (job.config_cancelamento_id ? `#${job.config_cancelamento_id}` : 'Nenhum')}</span>
                    <span>•</span>
                    <span>Mapeamento: {job.config_mapeamento_nome ?? (job.config_mapeamento_id ? `#${job.config_mapeamento_id}` : 'Nenhum')}</span>
                </div>
            </div>
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between xl:gap-6">
                <div className="space-y-2 min-w-[140px] xl:text-right">
                    <div>
                        <p className="text-xs text-muted-foreground">Criado</p>
                        <p className="text-sm font-mono">{formatDateOrDash(job.created_at)}</p>
                    </div>
                    <div>
                        <p className="text-xs text-muted-foreground">Atualizado</p>
                        <p className="text-sm font-mono">{formatDateOrDash(job.updated_at)}</p>
                    </div>
                </div>
                <div className="min-w-[220px] space-y-2">
                    <StatusChip status={statusMeta.chip} label={statusMeta.label} />
                    {job.erro && <p className="text-xs text-red-600 text-right break-words">Erro: {String(job.erro)}</p>}
                    {(pipelineInfo.message && (isProcessing || job.pipeline_stage_label)) && (
                        <div>
                            <p className="text-xs text-muted-foreground text-right">{pipelineInfo.message}</p>
                            <div className="h-2 rounded-full bg-slate-200 overflow-hidden mt-1">
                                <div className="h-full bg-primary transition-all" style={{ width: `${progressWidth}%` }} />
                            </div>
                            {typeof pipelineInfo.progress === 'number' && (
                                <p className="text-[10px] text-muted-foreground text-right mt-1">{pipelineInfo.progress}%</p>
                            )}
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 min-w-[220px]">
                    {isJobExporting(job) ? (
                        <div className="text-sm text-muted-foreground text-right">
                            {getExportStatusLabel(job.export_status)}
                            {job.export_progress != null ? ` — ${Math.round(job.export_progress)}%` : ''}
                        </div>
                    ) : job.arquivo_exportado ? (
                        <Button variant="link" className="px-0" onClick={() => onDownload(job.id)}>
                            Baixar ZIP
                        </Button>
                    ) : job.status === 'DONE' ? (
                        <div className="flex items-center gap-2">
                            {isExportStatusFailed(job.export_status) && (
                                <span className="text-xs text-red-600">Exportação falhou</span>
                            )}
                            <Button size="sm" variant="outline" onClick={() => onExport(job.id)}>
                                Exportar
                            </Button>
                        </div>
                    ) : null}
                    <Button variant="ghost" size="icon" onClick={() => onView(job.id)} aria-label="Ver conciliação">
                        <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                        variant="destructive"
                        size="icon"
                        onClick={() => onRequestDelete(job.id)}
                        aria-label="Deletar conciliação"
                    >
                        <Trash className="h-4 w-4" />
                    </Button>
                </div>
            </div>
        </div>
    );
};

const Conciliacoes = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
    const statusSnapshotRef = useRef<Record<number, { status?: JobStatus | null; stage?: string | null }>>({});
    const snapshotBootstrappedRef = useRef(false);

    const jobsQuery = useQuery<JobConciliacao[]>({
        queryKey: conciliacoesQueryKey,
        queryFn: async () => {
            const res = await fetchConciliacoes();
            return res.data?.data ?? res.data ?? [];
        },
        // Polla enquanto houver job em processamento ou exportação ativa.
        refetchInterval: (query) => {
            const list = query.state.data ?? [];
            return list.some((job) => shouldPollJob(job) || isJobExporting(job)) ? POLL_INTERVAL_MS : false;
        },
    });
    const jobs = jobsQuery.data ?? [];
    const loading = jobsQuery.isLoading;

    useEffect(() => {
        if (jobsQuery.isError) {
            console.error('Failed to fetch conciliacoes', jobsQuery.error);
            toast.error('Falha ao carregar conciliações');
        }
    }, [jobsQuery.isError, jobsQuery.error]);

    const applyStatusFeedback = useCallback((list: JobConciliacao[], notify: boolean) => {
        const snapshot = { ...statusSnapshotRef.current };
        list.forEach((job) => {
            const prev = snapshot[job.id];
            const jobLabel = job.nome || `Job #${job.id}`;
            if (notify && prev?.status !== job.status) {
                if (job.status === 'RUNNING') toast.info(`${jobLabel} em processamento`);
                else if (job.status === 'DONE') toast.success(`${jobLabel} finalizado`);
                else if (job.status === 'FAILED') toast.error(`${jobLabel} falhou`, { description: job.erro || undefined });
            }
            if (notify && prev?.stage !== job.pipeline_stage && job.pipeline_stage_label && shouldPollJob(job)) {
                // show pipeline stage label as info
                toast.message?.(job.pipeline_stage_label, { description: jobLabel });
            }
            snapshot[job.id] = { status: job.status, stage: job.pipeline_stage };
        });
        statusSnapshotRef.current = snapshot;
    }, []);

    // Notifica transições de status a cada atualização da query; a primeira carga só popula o snapshot.
    useEffect(() => {
        if (!jobsQuery.data) return;
        applyStatusFeedback(jobsQuery.data, snapshotBootstrappedRef.current);
        snapshotBootstrappedRef.current = true;
    }, [jobsQuery.data, applyStatusFeedback]);

    const deleteMutation = useMutation({
        mutationFn: (jobId: number) => deleteConciliacao(jobId),
        onSuccess: async () => {
            toast.success("Conciliação deletada");
            await queryClient.invalidateQueries({ queryKey: conciliacoesQueryKey });
        },
        onError: (error) => {
            console.error("Failed to delete conciliacao", error);
            toast.error("Falha ao deletar conciliação");
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
            setPendingDeleteId(null);
        },
    });

    const exportMutation = useMutation({
        mutationFn: (jobId: number) => exportConciliacao(jobId),
        onSuccess: async () => {
            toast.success('Exportação iniciada');
            await queryClient.invalidateQueries({ queryKey: conciliacoesQueryKey });
        },
        onError: (error) => {
            console.error('Falha ao iniciar exportação', error);
            const responseError = isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : undefined;
            toast.error(responseError || 'Falha ao iniciar exportação');
        },
    });

    const handleDeleteConfirm = useCallback(() => {
        if (!pendingDeleteId || deleteMutation.isPending) return;
        deleteMutation.mutate(pendingDeleteId);
    }, [pendingDeleteId, deleteMutation]);

    const handleDownload = useCallback(async (jobId: number) => {
        try {
            const res = await downloadConciliacaoFile(jobId);
            // Sem explicitName: o Content-Disposition do backend define o nome (com .zip).
            downloadFromResponse(res);
        } catch (error) {
            console.error('Falha ao baixar exportação', error);
            toast.error('Falha ao baixar exportação');
        }
    }, []);

    return (
        <PageSkeletonWrapper loading={loading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Conciliações</h1>
                        <p className="text-muted-foreground">Gerencie os jobs de conciliação</p>
                    </div>
                    <Button onClick={() => navigate("/conciliacoes/new")}>
                        <Plus className="mr-2 h-4 w-4" />
                        Nova Conciliação
                    </Button>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Jobs de Conciliação</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {loading ? (
                            <div>Carregando...</div>
                        ) : (
                            <div className="space-y-3">
                                {jobs.length === 0 ? (
                                    <div className="p-4 text-sm text-muted-foreground">Nenhuma conciliação encontrada.</div>
                                ) : (
                                    jobs.map((job) => (
                                        <JobRow
                                            key={job.id}
                                            job={job}
                                            onExport={(id) => exportMutation.mutate(id)}
                                            onDownload={handleDownload}
                                            onView={(id) => navigate(`/conciliacoes/${id}`)}
                                            onRequestDelete={(id) => {
                                                setPendingDeleteId(id);
                                                setDeleteDialogOpen(true);
                                            }}
                                        />
                                    ))
                                )}
                            </div>
                        )}
                    </CardContent>
                </Card>
                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={(open) => {
                        setDeleteDialogOpen(open);
                        if (!open) setPendingDeleteId(null);
                    }}
                    onConfirm={handleDeleteConfirm}
                    deleting={deleteMutation.isPending}
                    description="Deseja realmente deletar esta conciliação e seus resultados? Esta ação não pode ser desfeita."
                />
            </div>
        </PageSkeletonWrapper>
    );
};

export default Conciliacoes;
