import { useEffect, useMemo, useState } from "react";
import type { FC } from "react";
import { useNavigate } from "react-router-dom";
import { Database, CheckCircle2, PlayCircle, Plus, Eraser, Trash, Loader2 } from "lucide-react";
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MetricCard } from "@/components/MetricCard";
import PageSkeletonWrapper from "@/components/PageSkeletonWrapper";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useBasesQuery, basesQueryKey } from '@/hooks/useBases';
import { fetchConciliacoes } from '@/services/conciliacaoService';
import { fetchConfigsConciliacao, fetchConfigsEstorno, fetchConfigsCancelamento, fetchConfigsMapeamento } from '@/services/configsService';
import { maintenanceCleanup, maintenanceCleanupStorage } from '@/services/maintenanceService';
import { etapasLabel } from '@/lib/etapas';

const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;

const conciliacoesQueryKey = ['conciliacoes'] as const;
const configsSummaryQueryKey = ['configs', 'summary'] as const;

const MESSAGES = {
    CLEANUP_FAILED: 'Falha ao executar limpeza',
    CLEANUP_STORAGE_FAILED: 'Falha ao limpar arquivos',
    CLEANUP_DONE: 'Limpeza concluída',
    CLEANUP_STORAGE_DONE: 'Limpeza de arquivos concluída',
    LOAD_FAILED: 'Falha ao carregar dados do dashboard',
} as const;

const formatDateOrEmpty = (d?: string | null): string => {
    if (!d) return '';
    try {
        return new Date(d).toLocaleDateString('pt-BR');
    } catch {
        return '';
    }
};

type JobRowProps = {
    job: JobConciliacao;
    onView: (id: number) => void;
};

const JobRow: FC<JobRowProps> = ({ job, onView }) => (
    <div
        className="flex items-center justify-between p-3 rounded-lg border hover:bg-muted/50 transition-colors cursor-pointer"
        onClick={() => onView(job.id)}
    >
        <div className="flex-1">
            <p className="font-medium">{job.nome || `Job ${job.id}`}</p>
            <p className="text-sm text-muted-foreground">{etapasLabel(job.etapas)}{job.config_conciliacao_id ? ` • Config: #${job.config_conciliacao_id}` : ''}</p>
        </div>
        <div className="flex items-center gap-4">
            <span className="text-sm text-muted-foreground">{formatDateOrEmpty(job.created_at)}</span>
            <StatusChip status={(job.status || 'PENDING') as JobStatus} />
        </div>
    </div>
);

const Dashboard: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [confirmCleanupOpen, setConfirmCleanupOpen] = useState(false);
    const [confirmCleanupStorageOpen, setConfirmCleanupStorageOpen] = useState(false);

    const basesQuery = useBasesQuery();
    const bases = useMemo(() => basesQuery.data ?? [], [basesQuery.data]);

    const conciliacoesQuery = useQuery<JobConciliacao[]>({
        queryKey: conciliacoesQueryKey,
        queryFn: async () => {
            const res = await fetchConciliacoes();
            return (res.data?.data || res.data || []) as JobConciliacao[];
        },
    });
    const conciliacoes = useMemo(() => conciliacoesQuery.data ?? [], [conciliacoesQuery.data]);

    const configsQuery = useQuery({
        queryKey: configsSummaryQueryKey,
        queryFn: async () => {
            const [cfgCRes, cfgERes, cfgCancRes, cfgMapRes] = await Promise.all([
                fetchConfigsConciliacao(),
                fetchConfigsEstorno(),
                fetchConfigsCancelamento(),
                fetchConfigsMapeamento(),
            ]);
            return {
                conciliacao: (cfgCRes.data?.data || cfgCRes.data || []) as ConfigConciliacao[],
                estorno: (cfgERes.data?.data || cfgERes.data || []) as ConfigEstorno[],
                cancelamento: (cfgCancRes.data?.data || cfgCancRes.data || []) as ConfigCancelamento[],
                mapeamento: (cfgMapRes.data?.data || cfgMapRes.data || []) as ConfigMapeamento[],
            };
        },
    });

    const loading = basesQuery.isLoading || conciliacoesQuery.isLoading || configsQuery.isLoading;
    const hasLoadError = basesQuery.isError || conciliacoesQuery.isError || configsQuery.isError;

    useEffect(() => {
        if (hasLoadError) {
            toast.error(MESSAGES.LOAD_FAILED);
        }
    }, [hasLoadError]);

    const cleanupMutation = useMutation({
        mutationFn: () => maintenanceCleanup(),
        onSuccess: (res) => {
            const payload = res.data || {};
            toast.success(MESSAGES.CLEANUP_DONE, {
                description: `Uploads: ${payload.deletedUploads ?? 0}, Ingests: ${payload.deletedIngests ?? 0}, Exports: ${payload.deletedExports ?? 0}, Bases removidas: ${payload.deletedBases ?? 0}, Conciliações removidas: ${payload.deletedJobs ?? 0}, Atribuições removidas: ${payload.deletedRuns ?? 0}, Tabelas base dropadas: ${(payload.droppedTables || []).length}, Resultados dropados: ${(payload.droppedResultTables || []).length}`,
            });
            queryClient.invalidateQueries({ queryKey: basesQueryKey });
            queryClient.invalidateQueries({ queryKey: conciliacoesQueryKey });
            queryClient.invalidateQueries({ queryKey: configsSummaryQueryKey });
        },
        onError: (e: unknown) => {
            const err = e as { response?: { data?: { error?: string } }; message?: string };
            console.error('Dashboard: cleanup failed', e);
            toast.error(MESSAGES.CLEANUP_FAILED, { description: err?.response?.data?.error || err?.message });
        },
    });
    const cleaning = cleanupMutation.isPending;

    const cleanupStorageMutation = useMutation({
        mutationFn: () => maintenanceCleanupStorage(),
        onSuccess: (res) => {
            const payload = res.data || {};
            toast.success(MESSAGES.CLEANUP_STORAGE_DONE, {
                description: `Uploads: ${payload.deletedUploads ?? 0}, Ingests: ${payload.deletedIngests ?? 0}, Exports: ${payload.deletedExports ?? 0}`,
            });
        },
        onError: (e: unknown) => {
            const err = e as { response?: { data?: { error?: string } }; message?: string };
            console.error('Dashboard: cleanup storage failed', e);
            toast.error(MESSAGES.CLEANUP_STORAGE_FAILED, { description: err?.response?.data?.error || err?.message });
        },
    });
    const cleaningStorage = cleanupStorageMutation.isPending;

    const contabilCount = useMemo(() => bases.filter(b => b.tipo === 'CONTABIL').length, [bases]);
    const fiscalCount = useMemo(() => bases.filter(b => b.tipo === 'FISCAL').length, [bases]);
    const totalConciliacoes = conciliacoes.length;
    const runningJobs = useMemo(() => conciliacoes.filter(j => j.status === 'RUNNING').length, [conciliacoes]);
    const basesNotIngested = useMemo(() => bases.filter(b => !b.tabela_sqlite).length, [bases]);
    const totalConfigs = useMemo(() => {
        const configs = configsQuery.data;
        if (!configs) return 0;
        return configs.conciliacao.length + configs.estorno.length + configs.cancelamento.length + configs.mapeamento.length;
    }, [configsQuery.data]);

    const recentJobs = useMemo(() => conciliacoes.slice(0, 6), [conciliacoes]);

    const cutoff = useMemo(() => new Date(Date.now() - DAYS_30_MS), []);
    const contabilIngestedThisMonth = useMemo(() => bases.filter(b => b.tipo === 'CONTABIL' && b.created_at && new Date(b.created_at) > cutoff).length, [bases, cutoff]);
    const fiscalIngestedThisMonth = useMemo(() => bases.filter(b => b.tipo === 'FISCAL' && b.created_at && new Date(b.created_at) > cutoff).length, [bases, cutoff]);
    const percentActive = totalConciliacoes > 0 ? Math.round((runningJobs / totalConciliacoes) * 100) : 0;

    return (
        <PageSkeletonWrapper loading={loading}>
        <div className="space-y-6">
            <div>
                <h1 className="text-3xl font-bold">Dashboard</h1>
                <p className="text-muted-foreground">Visão geral do sistema de conciliação</p>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <MetricCard
                    title="Bases Contábeis"
                    value={String(contabilCount)}
                    icon={Database}
                    description={`${contabilIngestedThisMonth} ingeridas este mês`}
                />
                <MetricCard
                    title="Bases Fiscais"
                    value={String(fiscalCount)}
                    icon={Database}
                    description={`${fiscalIngestedThisMonth} ingeridas este mês`}
                />
                <MetricCard
                    title="Conciliações"
                    value={String(totalConciliacoes)}
                    icon={CheckCircle2}
                    description={totalConciliacoes > 0 ? `${percentActive}% ativos` : ''}
                />
                <MetricCard
                    title="Últimos Jobs"
                    value={String(recentJobs.length)}
                    icon={PlayCircle}
                    description={`${runningJobs} em execução`}
                />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
                <Card>
                    <CardHeader>
                        <CardTitle>Ações Rápidas</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        <Button className="w-full justify-start" onClick={() => navigate("/bases/new")}>
                            <Plus className="mr-2 h-4 w-4" />
                            Adicionar Base
                        </Button>
                        <Button className="w-full justify-start" variant="outline" onClick={() => navigate("/conciliacoes/new")}>
                            <Plus className="mr-2 h-4 w-4" />
                            Nova Conciliação
                        </Button>
                        <Button className="w-full justify-start" variant="secondary" onClick={() => setConfirmCleanupOpen(true)} disabled={cleaning}>
                            {cleaning ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eraser className="mr-2 h-4 w-4" />}
                            {cleaning ? 'Limpando...' : 'Limpar dados da aplicação'}
                        </Button>
                        <Button className="w-full justify-start" variant="outline" onClick={() => setConfirmCleanupStorageOpen(true)} disabled={cleaningStorage}>
                            {cleaningStorage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash className="mr-2 h-4 w-4" />}
                            {cleaningStorage ? 'Limpando arquivos...' : 'Limpar apenas arquivos'}
                        </Button>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Status do Sistema</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-muted-foreground">Bases não ingeridas</span>
                            <span className="font-medium">{basesNotIngested}</span>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-muted-foreground">Configurações</span>
                            <span className="font-medium">{totalConfigs}</span>
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-sm text-muted-foreground">Jobs em execução</span>
                            <span className="font-medium">{runningJobs}</span>
                        </div>
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Últimos Jobs Executados</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="space-y-4">
                        {recentJobs.length === 0 ? (
                            <p className="text-sm text-muted-foreground">Nenhum job encontrado</p>
                        ) : (
                            recentJobs.map((job) => (
                                <JobRow key={job.id} job={job} onView={(id) => navigate(`/conciliacoes/${id}`)} />
                            ))
                        )}
                    </div>
                </CardContent>
            </Card>

            <AlertDialog open={confirmCleanupOpen} onOpenChange={setConfirmCleanupOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Confirmar limpeza completa</AlertDialogTitle>
                        <AlertDialogDescription>
                            Essa ação remove uploads, ingests, exports, conciliações, atribuições e todos os registros de bases. Configurações, chaves e subtipos são mantidos. Deseja continuar?
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={cleaning} onClick={() => setConfirmCleanupOpen(false)}>Cancelar</AlertDialogCancel>
                        <AlertDialogAction disabled={cleaning} onClick={() => { setConfirmCleanupOpen(false); cleanupMutation.mutate(); }}>Confirmar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={confirmCleanupStorageOpen} onOpenChange={setConfirmCleanupStorageOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Confirmar limpeza de arquivos</AlertDialogTitle>
                        <AlertDialogDescription>
                            Essa ação remove apenas arquivos (uploads, ingests, exports). Nenhum dado do banco será alterado. Deseja continuar?
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={cleaningStorage} onClick={() => setConfirmCleanupStorageOpen(false)}>Cancelar</AlertDialogCancel>
                        <AlertDialogAction disabled={cleaningStorage} onClick={() => { setConfirmCleanupStorageOpen(false); cleanupStorageMutation.mutate(); }}>Confirmar</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
        </PageSkeletonWrapper>
    );
};

export default Dashboard;
