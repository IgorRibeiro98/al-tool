import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Plus, Upload, Eye, Trash, X, Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import { ingestBase, deleteBase, createDerivedColumn, getDerivedColumnJobStatus } from '@/services/baseService';
import { useBasesQuery, useBaseColumnsQuery, basesQueryKey } from '@/hooks/useBases';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { StatusChip } from '@/components/StatusChip';
import { getConversionStatusMeta, getIngestStatusMeta, isConversionStatusActive, isIngestStatusActive } from '@/lib/baseStatus';
import { Switch } from "@/components/ui/switch";
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogCancel,
} from '@/components/ui/alert-dialog';

const POLL_INTERVAL_MS = 5000;
const TRUNCATE_LENGTH = 160;

const truncate = (value?: string | null, maxLength = TRUNCATE_LENGTH): string | null => {
    if (!value) return null;
    return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value;
};

function formatDate(date?: string | null): string {
    if (!date) return '-';
    try {
        return new Date(date).toLocaleDateString('pt-BR');
    } catch {
        return '-';
    }
}

type BaseRowProps = {
    base: Base;
    ingestHandler: (id: number, options?: { auto?: boolean }) => void;
    ingestState?: boolean;
    onDeleteConfirm: (id: number) => void;
    onAddColumns: (id: number) => void;
    navigate: (to: string) => void;
};

const BaseRow: FC<BaseRowProps> = ({ base, ingestHandler, ingestState, onDeleteConfirm, onAddColumns, navigate }) => {
    const conversionMeta = getConversionStatusMeta(base.conversion_status);
    const ingestMeta = getIngestStatusMeta(base);
    const conversionError = base.conversion_status === 'FAILED' ? truncate(base.conversion_error) : null;
    const ingestError = base.ingest_status === 'FAILED' ? truncate(base.ingest_job?.erro) : null;
    const canIngest = !base.tabela_sqlite && base.conversion_status === 'READY' && !isIngestStatusActive(base);
    const disableActions = isConversionStatusActive(base.conversion_status) || isIngestStatusActive(base);

    return (
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between p-4 rounded-lg border hover:bg-muted/50 transition-colors">
            <div className="flex items-center gap-4 flex-1">
                <Badge variant={base.tipo === 'CONTABIL' ? 'default' : 'secondary'}>{base.tipo}</Badge>
                <div>
                    <p className="font-medium">{base.nome || `Base ${base.id}`}</p>
                    <p className="text-sm text-muted-foreground">Período: {base.periodo || '-'}</p>
                </div>
            </div>
            <div className="flex flex-wrap items-start gap-6">
                <div className="min-w-[180px] space-y-1">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Conversão</p>
                    <StatusChip status={conversionMeta.chip} label={conversionMeta.label} />
                    {conversionError && <p className="text-xs text-destructive break-words">{conversionError}</p>}
                </div>
                <div className="min-w-[180px] space-y-1">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Ingestão</p>
                    <StatusChip status={ingestMeta.chip} label={ingestMeta.label} />
                    {ingestError && <p className="text-xs text-destructive break-words">{ingestError}</p>}
                </div>
                <div className="flex flex-col gap-3 min-w-[200px]">
                    <span className="text-sm text-muted-foreground">Criada em {formatDate(base.created_at)}</span>
                    <div className="flex flex-wrap gap-2">
                        {canIngest && (
                            <Button variant="outline" size="sm" onClick={() => ingestHandler(base.id)} disabled={!!ingestState}>
                                <Upload className="mr-2 h-4 w-4" />
                                {ingestState ? 'Ingerindo...' : 'Ingerir'}
                            </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => navigate(`/bases/${base.id}`)} aria-label="Ver base" disabled={disableActions}>
                            <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => onAddColumns(base.id)} aria-label="Adicionar colunas" disabled={disableActions}>
                            <Plus className="h-4 w-4" />
                        </Button>
                        <Button variant="destructive" size="icon" onClick={() => onDeleteConfirm(base.id)} aria-label="Deletar base" disabled={disableActions}>
                            <Trash className="h-4 w-4" />
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
};

const Bases = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [ingesting, setIngesting] = useState<Record<number, boolean>>({});
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
    const [addColsDialogOpen, setAddColsDialogOpen] = useState(false);
    const [dialogBaseId, setDialogBaseId] = useState<number | null>(null);
    const [dialogNewColsSelection, setDialogNewColsSelection] = useState<string[]>(['ABS']);
    const [dialogAbsSourceColumn, setDialogAbsSourceColumn] = useState<string | null>(null);
    const [dialogInverterSourceColumn, setDialogInverterSourceColumn] = useState<string | null>(null);
    const [dialogLoading, setDialogLoading] = useState(false);
    // Track derived column jobs in progress with their status
    const [derivedColumnJobs, setDerivedColumnJobs] = useState<Record<string, {
        jobId: number;
        baseId: number;
        op: string;
        status: string;
        progress: number;
        processedRows: number;
        totalRows: number;
        error?: string;
    }>>({});
    const [autoIngestEnabled, setAutoIngestEnabled] = useState<boolean>(() => {
        if (typeof window === 'undefined') return true;
        const stored = window.localStorage.getItem('autoIngestEnabled');
        if (stored === 'false') return false;
        return true;
    });
    const statusSnapshotRef = useRef<Record<number, { conversion: string | null; ingest: JobStatus | null }>>({});
    const snapshotBootstrappedRef = useRef(false);
    const autoIngestTriggeredRef = useRef<Record<number, boolean>>({});
    const autoIngestDisabledByErrorRef = useRef(false);
    const pollTimeoutsRef = useRef<Set<number>>(new Set());
    const isMountedRef = useRef(true);

    useEffect(() => {
        isMountedRef.current = true;
        const timeouts = pollTimeoutsRef.current;
        return () => {
            isMountedRef.current = false;
            timeouts.forEach((t) => window.clearTimeout(t));
            timeouts.clear();
        };
    }, []);

    const schedulePoll = useCallback((fn: () => void, delay: number) => {
        if (!isMountedRef.current) return;
        const t = window.setTimeout(() => {
            pollTimeoutsRef.current.delete(t);
            fn();
        }, delay);
        pollTimeoutsRef.current.add(t);
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem('autoIngestEnabled', String(autoIngestEnabled));
    }, [autoIngestEnabled]);

    // Lista de bases com polling condicional: só refaz a cada 5s enquanto houver conversão/ingestão ativa.
    const basesQuery = useBasesQuery({
        refetchInterval: (query) => {
            const list = query.state.data ?? [];
            const hasActive = list.some((base) => isConversionStatusActive(base.conversion_status) || isIngestStatusActive(base));
            return hasActive ? POLL_INTERVAL_MS : false;
        },
    });
    const basesData = basesQuery.data;
    const bases = useMemo(() => basesData ?? [], [basesData]);
    const loading = basesQuery.isLoading;

    const applyStatusFeedback = useCallback((list: Base[], notify: boolean) => {
        const snapshot = statusSnapshotRef.current;
        list.forEach((base) => {
            const prev = snapshot[base.id] || { conversion: null, ingest: null };
            const nextConversion = base.conversion_status ?? null;
            const nextIngest = base.ingest_status ?? (base.tabela_sqlite ? 'DONE' : null);
            const baseLabel = base.nome || `Base #${base.id}`;

            if (notify && prev.conversion !== nextConversion) {
                if (nextConversion === 'READY') {
                    toast.success(`${baseLabel} convertida com sucesso`);
                } else if (nextConversion === 'RUNNING' || nextConversion === 'PROCESSING') {
                    toast.info(`Conversão da ${baseLabel} iniciada`);
                } else if (nextConversion === 'FAILED') {
                    toast.error(`Falha na conversão da ${baseLabel}`, { description: base.conversion_error || undefined });
                }
            }

            if (notify && prev.ingest !== nextIngest) {
                if (nextIngest === 'PENDING') {
                    toast.info(`Ingestão da ${baseLabel} entrou na fila`);
                } else if (nextIngest === 'RUNNING') {
                    toast.info(`Ingestão da ${baseLabel} em andamento`);
                } else if (nextIngest === 'DONE') {
                    toast.success(`Ingestão da ${baseLabel} concluída`);
                } else if (nextIngest === 'FAILED') {
                    toast.error(`Falha na ingestão da ${baseLabel}`, { description: base.ingest_job?.erro || undefined });
                }
            }

            snapshot[base.id] = { conversion: nextConversion, ingest: nextIngest };
        });
        statusSnapshotRef.current = snapshot;
    }, []);

    // Reage aos dados da query (não busca nada): compara com o snapshot anterior para emitir toasts
    // de transição de status. A primeira carga só semeia o snapshot, sem notificar.
    useEffect(() => {
        if (!basesData) return;
        applyStatusFeedback(basesData, snapshotBootstrappedRef.current);
        if (!snapshotBootstrappedRef.current) snapshotBootstrappedRef.current = true;
    }, [basesData, applyStatusFeedback]);

    // Erro só na carga inicial: falhas de refetch em background (polling) mantêm os dados e ficam silenciosas.
    useEffect(() => {
        if (basesQuery.isError && basesData === undefined) {
            toast.error('Falha ao carregar bases');
        }
    }, [basesQuery.isError, basesData]);

    const invalidateBases = useCallback(() => {
        queryClient.invalidateQueries({ queryKey: basesQueryKey });
    }, [queryClient]);

    const ingestMutation = useMutation({
        mutationFn: ({ id }: { id: number; auto?: boolean }) => ingestBase(id),
        onMutate: ({ id }) => {
            setIngesting((prev) => ({ ...prev, [id]: true }));
        },
        onSuccess: (_data, { auto }) => {
            toast.info(
                auto
                    ? 'Ingestão automática iniciada. Status atualizado automaticamente.'
                    : 'Ingestão enviada para processamento. Status atualizado automaticamente.'
            );
            invalidateBases();
        },
        onError: (e, { auto }) => {
            console.error('Ingest failed', e);
            toast.error('Falha ao iniciar ingestão');
            if (auto && !autoIngestDisabledByErrorRef.current) {
                autoIngestDisabledByErrorRef.current = true;
                setAutoIngestEnabled(false);
                toast.error('Ingestão automática desativada após falha. Habilite novamente se desejar continuar.');
            }
        },
        onSettled: (_data, _error, { id }) => {
            setIngesting((prev) => ({ ...prev, [id]: false }));
        },
    });
    const { mutate: ingestMutate } = ingestMutation;

    const handleIngest = useCallback((id: number, options?: { auto?: boolean }) => {
        ingestMutate({ id, auto: options?.auto });
    }, [ingestMutate]);

    useEffect(() => {
        if (!autoIngestEnabled) return;
        bases.forEach((base) => {
            const readyForIngest = base.conversion_status === 'READY' && !base.tabela_sqlite
                && !isIngestStatusActive(base) && base.ingest_status !== 'FAILED';
            if (readyForIngest && !autoIngestTriggeredRef.current[base.id]) {
                autoIngestTriggeredRef.current[base.id] = true;
                handleIngest(base.id, { auto: true });
            } else if (!readyForIngest) {
                autoIngestTriggeredRef.current[base.id] = false;
            }
        });
    }, [bases, autoIngestEnabled, handleIngest]);

    const confirmDelete = useCallback((id: number) => {
        setPendingDeleteId(id);
        setDeleteDialogOpen(true);
    }, []);

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteBase(id),
        onSuccess: () => {
            toast.success('Base removida');
            invalidateBases();
        },
        onError: (e) => {
            console.error('Delete failed', e);
            toast.error('Falha ao deletar base');
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
            setPendingDeleteId(null);
        },
    });

    // Colunas da base selecionada no dialog (cacheadas por base via query compartilhada).
    const dialogColumnsQuery = useBaseColumnsQuery(addColsDialogOpen ? dialogBaseId : null);
    const dialogBaseColumns = dialogColumnsQuery.data ?? [];

    useEffect(() => {
        if (dialogColumnsQuery.isError) {
            toast.error('Falha ao carregar colunas da base');
        }
    }, [dialogColumnsQuery.isError]);

    const openAddColsDialog = useCallback((baseId: number) => {
        setDialogBaseId(baseId);
        setAddColsDialogOpen(true);
        setDialogNewColsSelection(['ABS']);
        setDialogAbsSourceColumn(null);
        setDialogInverterSourceColumn(null);
    }, []);

    const closeAddColsDialog = () => {
        setAddColsDialogOpen(false);
        setDialogBaseId(null);
        setDialogNewColsSelection(['ABS']);
        setDialogAbsSourceColumn(null);
        setDialogInverterSourceColumn(null);
        setDialogLoading(false);
    };

    // Polling manual de job de coluna derivada: acompanha progresso de um job específico
    // (não é fetching de lista), por isso permanece fora do react-query.
    const pollDerivedColumnJob = useCallback((baseId: number, jobId: number, op: string) => {
        const pollInterval = 2000;
        const maxConsecutiveErrors = 5;
        const jobKey = `${baseId}-${op}`;
        let consecutiveErrors = 0;
        const poll = async () => {
            try {
                const resp = await getDerivedColumnJobStatus(baseId, jobId);
                if (!isMountedRef.current) return;
                consecutiveErrors = 0;
                const job = resp.data.job;

                setDerivedColumnJobs(prev => ({
                    ...prev,
                    [jobKey]: {
                        jobId,
                        baseId,
                        op,
                        status: job.status,
                        progress: job.progress || 0,
                        processedRows: job.processed_rows || 0,
                        totalRows: job.total_rows || 0,
                        error: job.error
                    }
                }));

                if (job.status === 'DONE') {
                    toast.success(`Coluna ${op} criada com sucesso (${job.processed_rows} linhas)`);
                    schedulePoll(() => {
                        setDerivedColumnJobs(prev => {
                            const updated = { ...prev };
                            delete updated[jobKey];
                            return updated;
                        });
                    }, 3000);
                    invalidateBases();
                    return;
                }
                if (job.status === 'FAILED') {
                    toast.error(`Falha ao criar coluna ${op}: ${job.error || 'Erro desconhecido'}`);
                    schedulePoll(() => {
                        setDerivedColumnJobs(prev => {
                            const updated = { ...prev };
                            delete updated[jobKey];
                            return updated;
                        });
                    }, 5000);
                    return;
                }
                schedulePoll(poll, pollInterval);
            } catch (e) {
                console.error('Error polling derived column job', e);
                consecutiveErrors += 1;
                if (consecutiveErrors >= maxConsecutiveErrors) {
                    if (isMountedRef.current) {
                        toast.error(`Não foi possível acompanhar o job da coluna ${op}. Atualize a página para verificar o status.`);
                        setDerivedColumnJobs(prev => {
                            const updated = { ...prev };
                            delete updated[jobKey];
                            return updated;
                        });
                    }
                    return;
                }
                schedulePoll(poll, pollInterval * 2);
            }
        };
        poll();
    }, [invalidateBases, schedulePoll]);

    const handleCreateAbsColumnDialog = async () => {
        if (!dialogBaseId) return toast.error('Base inválida');
        if (!dialogAbsSourceColumn) return toast.error('Selecione a coluna de origem para ABS');
        const jobKey = `${dialogBaseId}-ABS`;
        try {
            setDialogLoading(true);
            const resp = await createDerivedColumn(dialogBaseId, dialogAbsSourceColumn as string, 'ABS');
            if (resp.data.background) {
                // Track job in state for visual feedback
                setDerivedColumnJobs(prev => ({
                    ...prev,
                    [jobKey]: {
                        jobId: resp.data.jobId,
                        baseId: dialogBaseId,
                        op: 'ABS',
                        status: 'RUNNING',
                        progress: 0,
                        processedRows: 0,
                        totalRows: resp.data.rowCount || 0
                    }
                }));
                toast.info(resp.data.message || 'Processamento iniciado em background');
                pollDerivedColumnJob(dialogBaseId, resp.data.jobId, 'ABS');
            } else {
                toast.success(`Coluna ${resp.data.column} criada (${resp.data.rowsUpdated} linhas atualizadas)`);
                invalidateBases();
            }
        } catch (e) {
            console.error('create ABS failed (dialog)', e);
            toast.error(e instanceof Error && e.message ? e.message : 'Falha ao criar coluna ABS');
        } finally {
            setDialogLoading(false);
        }
    };

    const handleCreateInverterColumnDialog = async () => {
        if (!dialogBaseId) return toast.error('Base inválida');
        if (!dialogInverterSourceColumn) return toast.error('Selecione a coluna de origem para INVERTER');
        const jobKey = `${dialogBaseId}-INVERTER`;
        try {
            setDialogLoading(true);
            const resp = await createDerivedColumn(dialogBaseId, dialogInverterSourceColumn as string, 'INVERTER');
            if (resp.data.background) {
                // Track job in state for visual feedback
                setDerivedColumnJobs(prev => ({
                    ...prev,
                    [jobKey]: {
                        jobId: resp.data.jobId,
                        baseId: dialogBaseId,
                        op: 'INVERTER',
                        status: 'RUNNING',
                        progress: 0,
                        processedRows: 0,
                        totalRows: resp.data.rowCount || 0
                    }
                }));
                toast.info(resp.data.message || 'Processamento iniciado em background');
                pollDerivedColumnJob(dialogBaseId, resp.data.jobId, 'INVERTER');
            } else {
                toast.success(`Coluna ${resp.data.column} criada (${resp.data.rowsUpdated} linhas atualizadas)`);
                invalidateBases();
            }
        } catch (e) {
            console.error('create INVERTER failed (dialog)', e);
            toast.error(e instanceof Error && e.message ? e.message : 'Falha ao criar coluna INVERTER');
        } finally {
            setDialogLoading(false);
        }
    };

    return (
        <PageSkeletonWrapper loading={loading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Bases</h1>
                        <p className="text-muted-foreground">Gerencie as bases contábeis e fiscais</p>
                    </div>
                    <div className="flex items-center gap-4">
                        <div className="flex items-center gap-2">
                            <Switch id="auto-ingest-toggle" checked={autoIngestEnabled} onCheckedChange={setAutoIngestEnabled} />
                            <label htmlFor="auto-ingest-toggle" className="text-sm text-muted-foreground">Ingestão automática</label>
                        </div>
                        <Button onClick={() => navigate("/bases/new")}>
                            <Plus className="mr-2 h-4 w-4" />
                            Nova Base
                        </Button>
                    </div>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Bases Cadastradas</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {loading ? (
                                <div>Carregando...</div>
                            ) : bases.length === 0 ? (
                                <p className="text-sm text-muted-foreground py-8 text-center">
                                    Nenhuma base cadastrada. Clique em "Nova Base" para começar.
                                </p>
                            ) : (
                                bases.map((base) => (
                                    <BaseRow
                                        key={base.id}
                                        base={base}
                                        ingestHandler={handleIngest}
                                        ingestState={ingesting[base.id]}
                                        onDeleteConfirm={confirmDelete}
                                        onAddColumns={openAddColsDialog}
                                        navigate={navigate}
                                    />
                                ))
                            )}
                        </div>
                    </CardContent>
                </Card>
                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={setDeleteDialogOpen}
                    deleting={deleteMutation.isPending}
                    description="Deseja realmente deletar esta base? Esta ação removerá tabela e arquivos e não pode ser desfeita."
                    onConfirm={() => {
                        if (pendingDeleteId !== null) deleteMutation.mutate(pendingDeleteId);
                    }}
                />
                <AlertDialog open={addColsDialogOpen} onOpenChange={setAddColsDialogOpen}>
                    <AlertDialogContent className="min-w-[50%]">
                        <AlertDialogHeader>
                            <AlertDialogTitle className="flex items-center justify-between w-full">
                                <span className="mr-auto">
                                    Adicionar novas colunas
                                </span>
                                <AlertDialogCancel className="ml-auto" onClick={closeAddColsDialog}>
                                    <X />
                                </AlertDialogCancel>
                            </AlertDialogTitle>
                            <AlertDialogDescription>Adicione colunas derivadas (ABS / INVERTER) para a base selecionada.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <div className="p-4">
                            <div className="space-y-3">
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                                    <div className="col-span-12 md:col-span-2 flex items-center">
                                        <label className="flex items-center gap-2">
                                            <Checkbox checked={dialogNewColsSelection.includes('ABS')} onCheckedChange={(v) => {
                                                const checked = v === true;
                                                setDialogNewColsSelection((prev) => {
                                                    if (checked) return Array.from(new Set([...prev, 'ABS']));
                                                    return prev.filter(p => p !== 'ABS');
                                                });
                                            }} />
                                            <span className="text-sm">ABS</span>
                                        </label>
                                    </div>

                                    <div className="col-span-12 md:col-span-6">
                                        {Array.isArray(dialogBaseColumns) && dialogBaseColumns.length > 0 ? (
                                            <Select value={dialogAbsSourceColumn ?? undefined} onValueChange={(v) => setDialogAbsSourceColumn(!v || v === '__none' ? null : v)}>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Coluna origem (ABS)" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {dialogBaseColumns.map((c) => (
                                                        <SelectItem key={c.sqlite_name} value={c.sqlite_name}>{c.excel_name || c.sqlite_name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        ) : (
                                            <div className="text-xs text-muted-foreground">Carregue o preview para listar colunas</div>
                                        )}
                                    </div>

                                    <div className="col-span-12 md:col-span-2 flex items-center gap-2 justify-start">
                                        <Button
                                            onClick={handleCreateAbsColumnDialog}
                                            disabled={
                                                !dialogNewColsSelection.includes('ABS') ||
                                                !dialogAbsSourceColumn ||
                                                dialogLoading ||
                                                (dialogBaseId != null && derivedColumnJobs[`${dialogBaseId}-ABS`]?.status === 'RUNNING')
                                            }
                                        >
                                            {dialogBaseId != null && derivedColumnJobs[`${dialogBaseId}-ABS`]?.status === 'RUNNING' ? (
                                                <>
                                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                    Processando...
                                                </>
                                            ) : (
                                                'Criar coluna'
                                            )}
                                        </Button>
                                        <Button variant="outline" onClick={() => { setDialogNewColsSelection((prev) => prev.filter(p => p !== 'ABS')); setDialogAbsSourceColumn(null); }}>Limpar</Button>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-4">
                                    <div className="col-span-12 md:col-span-2 flex items-center">
                                        <label className="flex items-center gap-2">
                                            <Checkbox checked={dialogNewColsSelection.includes('INVERTER')} onCheckedChange={(v) => {
                                                const checked = v === true;
                                                setDialogNewColsSelection((prev) => {
                                                    if (checked) return Array.from(new Set([...prev, 'INVERTER']));
                                                    return prev.filter(p => p !== 'INVERTER');
                                                });
                                            }} />
                                            <span className="text-sm">INVERTER</span>
                                        </label>
                                    </div>

                                    <div className="col-span-12 md:col-span-6">
                                        {Array.isArray(dialogBaseColumns) && dialogBaseColumns.length > 0 ? (
                                            <Select value={dialogInverterSourceColumn ?? undefined} onValueChange={(v) => setDialogInverterSourceColumn(!v || v === '__none' ? null : v)}>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Coluna origem (INVERTER)" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {dialogBaseColumns.map((c) => (
                                                        <SelectItem key={c.sqlite_name} value={c.sqlite_name}>{c.excel_name || c.sqlite_name}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        ) : (
                                            <div className="text-xs text-muted-foreground">Carregue o preview para listar colunas</div>
                                        )}
                                    </div>


                                    <div className="col-span-12 md:col-span-2 flex items-center gap-2 justify-start">
                                        <Button
                                            onClick={handleCreateInverterColumnDialog}
                                            disabled={
                                                !dialogNewColsSelection.includes('INVERTER') ||
                                                !dialogInverterSourceColumn ||
                                                dialogLoading ||
                                                (dialogBaseId != null && derivedColumnJobs[`${dialogBaseId}-INVERTER`]?.status === 'RUNNING')
                                            }
                                        >
                                            {dialogBaseId != null && derivedColumnJobs[`${dialogBaseId}-INVERTER`]?.status === 'RUNNING' ? (
                                                <>
                                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                    Processando...
                                                </>
                                            ) : (
                                                'Criar coluna'
                                            )}
                                        </Button>
                                        <Button variant="outline" onClick={() => { setDialogNewColsSelection((prev) => prev.filter(p => p !== 'INVERTER')); setDialogInverterSourceColumn(null); }}>Limpar</Button>
                                    </div>
                                </div>

                                {/* Progress indicators for running derived column jobs */}
                                {dialogBaseId && Object.entries(derivedColumnJobs).filter(([key]) => key.startsWith(`${dialogBaseId}-`)).length > 0 && (
                                    <div className="space-y-3 pt-4 border-t mt-4">
                                        <p className="text-sm font-medium text-muted-foreground">Jobs em andamento</p>
                                        {Object.entries(derivedColumnJobs)
                                            .filter(([key]) => key.startsWith(`${dialogBaseId}-`))
                                            .map(([key, job]) => (
                                                <div key={key} className="space-y-2 p-3 rounded-lg bg-muted/30 border">
                                                    <div className="flex items-center justify-between">
                                                        <div className="flex items-center gap-2">
                                                            {job.status === 'RUNNING' || job.status === 'PENDING' ? (
                                                                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                                                            ) : job.status === 'DONE' ? (
                                                                <span className="text-green-500">✓</span>
                                                            ) : (
                                                                <span className="text-destructive">✗</span>
                                                            )}
                                                            <span className="text-sm font-medium">Coluna {job.op}</span>
                                                        </div>
                                                        <span className="text-sm text-muted-foreground">
                                                            {job.status === 'DONE' ? 'Concluído' :
                                                                job.status === 'FAILED' ? 'Falhou' :
                                                                    `${job.progress}%`}
                                                        </span>
                                                    </div>
                                                    {(job.status === 'RUNNING' || job.status === 'PENDING') && (
                                                        <>
                                                            <Progress value={job.progress} className="h-2" />
                                                            <p className="text-xs text-muted-foreground">
                                                                {job.processedRows.toLocaleString()} / {job.totalRows.toLocaleString()} linhas processadas
                                                            </p>
                                                        </>
                                                    )}
                                                    {job.status === 'FAILED' && job.error && (
                                                        <p className="text-xs text-destructive">{job.error}</p>
                                                    )}
                                                </div>
                                            ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </AlertDialogContent>
                </AlertDialog>
            </div>
        </PageSkeletonWrapper>
    );
};

export default Bases;
