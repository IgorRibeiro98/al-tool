import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ArrowLeft, Trash, Loader2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import {
    getBase,
    fetchBasePreview,
    deleteBase,
    createDerivedColumn,
    getDerivedColumnJobStatus,
    reuseMonetaryFlags,
    fetchBases,
    updateBase,
    setBaseColumnMonetary,
} from '@/services/baseService';
import { useBaseColumnsQuery, basesQueryKey, baseColumnsQueryKey } from '@/hooks/useBases';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import AvisosCard from '@/components/AvisosCard';
import ColunaValorCard from '@/components/ColunaValorCard';
import { toast } from 'sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { StatusChip } from '@/components/StatusChip';
import {
    getConversionStatusMeta,
    getIngestStatusMeta,
    isConversionStatusActive,
    isIngestStatusActive,
} from '@/lib/baseStatus';

const POLL_INTERVAL_MS = 5000;
const PREVIEW_CONTAINER_MAX_HEIGHT = '48vh';
const PREVIEW_CONTAINER_MAX_WIDTH = '80vw';

const truncate = (value?: string | null, maxLength = 200): string | null => {
    if (!value) return null;
    return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value;
};

function formatDateOrDash(date?: string | null): string {
    if (!date) return '-';
    try {
        return new Date(date).toLocaleDateString('pt-BR');
    } catch {
        return '-';
    }
}

type DerivedOp = 'ABS' | 'INVERTER';

const BaseDetails: FC = () => {
    const navigate = useNavigate();
    const { id } = useParams();
    const queryClient = useQueryClient();
    const numId = Number(id);
    const hasValidId = Number.isFinite(numId) && numId > 0;

    const [newColsSelection, setNewColsSelection] = useState<string[]>(['ABS']);
    const [absSourceColumn, setAbsSourceColumn] = useState<string | null>(null);
    const [inverterSourceColumn, setInverterSourceColumn] = useState<string | null>(null);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [selectedReference, setSelectedReference] = useState<number | null>(null);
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
    const lastBaseRef = useRef<Base | null>(null);
    const referenceBaseIdRef = useRef<number | null>(null);
    const isMountedRef = useRef(true);
    const jobTimeoutIdsRef = useRef<Set<number>>(new Set());

    useEffect(() => {
        isMountedRef.current = true;
        const timeouts = jobTimeoutIdsRef.current;
        return () => {
            isMountedRef.current = false;
            timeouts.forEach((tid) => window.clearTimeout(tid));
            timeouts.clear();
        };
    }, []);

    const scheduleJobTimeout = useCallback((fn: () => void, delay: number) => {
        if (!isMountedRef.current) return;
        const tid = window.setTimeout(() => {
            jobTimeoutIdsRef.current.delete(tid);
            if (!isMountedRef.current) return;
            fn();
        }, delay);
        jobTimeoutIdsRef.current.add(tid);
    }, []);

    // Detalhe da base com polling condicional: só refaz a cada 5s enquanto conversão/ingestão estiver ativa.
    const baseQuery = useQuery<Base>({
        queryKey: ['bases', numId],
        queryFn: async () => (await getBase(numId)).data as Base,
        enabled: hasValidId,
        refetchInterval: (query) => {
            const current = query.state.data;
            const active = !!current && (isConversionStatusActive(current.conversion_status) || isIngestStatusActive(current));
            return active ? POLL_INTERVAL_MS : false;
        },
    });
    const baseData = baseQuery.data;
    const base = baseData ?? null;
    const loading = baseQuery.isLoading;

    // Preview e colunas só existem após a ingestão criar a tabela.
    const columnsQuery = useBaseColumnsQuery(base?.tabela_sqlite ? numId : null);
    const baseColumns = useMemo(() => columnsQuery.data ?? [], [columnsQuery.data]);

    const previewQuery = useQuery<BasePreview>({
        queryKey: ['bases', numId, 'preview'],
        queryFn: async () => (await fetchBasePreview(numId)).data as BasePreview,
        enabled: hasValidId && !!base?.tabela_sqlite,
    });
    const preview = previewQuery.data ?? null;
    const previewLoading = previewQuery.isLoading || columnsQuery.isLoading;

    // Toast "Ingestão concluída" apenas na transição (sem tabela -> com tabela); a primeira carga só semeia o snapshot.
    useEffect(() => {
        if (!baseData) return;
        const previous = lastBaseRef.current;
        if (previous && previous.id === baseData.id && !previous.tabela_sqlite && baseData.tabela_sqlite) {
            toast.success('Ingestão concluída. Atualizando preview...');
        }
        lastBaseRef.current = baseData;
    }, [baseData]);

    // Erro só na carga inicial: falhas de refetch em background (polling) mantêm os dados e ficam silenciosas.
    useEffect(() => {
        if (baseQuery.isError && baseData === undefined) {
            toast.error('Falha ao carregar detalhes da base');
        }
    }, [baseQuery.isError, baseData]);

    useEffect(() => {
        if (previewQuery.isError || columnsQuery.isError) {
            toast.error('Falha ao atualizar preview da base');
        }
    }, [previewQuery.isError, columnsQuery.isError]);

    // A seleção de referência só é redefinida ao trocar de base (não em refetches do polling).
    useEffect(() => {
        if (!baseData) return;
        if (referenceBaseIdRef.current !== baseData.id) {
            referenceBaseIdRef.current = baseData.id;
            setSelectedReference(baseData.reference_base_id ?? null);
        }
    }, [baseData]);

    const baseTipo = base?.tipo;
    const baseSubtype = base?.subtype ?? null;

    // Candidatos a modelo de referência (mesmo tipo/subtipo).
    const referenceCandidatesQuery = useQuery<Base[]>({
        queryKey: ['bases', { tipo: baseTipo ?? null, subtype: baseSubtype }],
        queryFn: async () => {
            const params: Record<string, unknown> = { tipo: baseTipo };
            if (baseSubtype) params.subtype = baseSubtype;
            const resp = await fetchBases(params);
            return (resp.data?.data ?? []) as Base[];
        },
        enabled: !!baseTipo,
    });
    const referenceCandidates = useMemo(
        () => (referenceCandidatesQuery.data ?? []).filter((r) => r.id !== numId && !!r.tabela_sqlite),
        [referenceCandidatesQuery.data, numId]
    );

    // Invalida detalhe, preview e colunas desta base (as três queries compartilham o prefixo ['bases', numId]).
    const invalidateBaseDetail = useCallback(() => {
        queryClient.invalidateQueries({ queryKey: ['bases', numId] });
    }, [queryClient, numId]);

    const conversionMeta = getConversionStatusMeta(base?.conversion_status);
    const ingestMeta = getIngestStatusMeta(base ?? undefined);
    const conversionError = base?.conversion_status === 'FAILED' ? truncate(base?.conversion_error) : null;
    const ingestError = base?.ingest_status === 'FAILED' ? truncate(base?.ingest_job?.erro) : null;

    const deleteMutation = useMutation({
        mutationFn: (baseId: number) => deleteBase(baseId),
        onSuccess: () => {
            toast.success('Base deletada');
            navigate('/bases');
            queryClient.removeQueries({ queryKey: ['bases', numId] });
            queryClient.invalidateQueries({ queryKey: basesQueryKey });
        },
        onError: (e) => {
            console.error('Delete base failed', e);
            toast.error('Falha ao deletar base');
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
        },
    });

    const saveReferenceMutation = useMutation({
        mutationFn: async (referenceId: number | null) => {
            await updateBase(numId, { reference_base_id: referenceId });
            toast.success('Base atualizada');
            if (referenceId) {
                try {
                    await reuseMonetaryFlags(referenceId, { targetBaseIds: [numId], matchBy: 'excel_name', override: true });
                    toast.success('Flags do modelo aplicadas automaticamente');
                } catch (rfErr) {
                    console.error('Auto-apply reference flags failed', rfErr);
                    const axiosErr = rfErr as { response?: { data?: { error?: string } | string }; message?: string };
                    const data = axiosErr?.response?.data;
                    const serverMsg = (typeof data === 'object' && data?.error) || (typeof data === 'string' && data)
                        || axiosErr?.message || 'Falha ao aplicar flags do modelo automaticamente';
                    toast.error(String(serverMsg));
                }
            }
        },
        onSuccess: () => {
            invalidateBaseDetail();
        },
        onError: (e) => {
            console.error('Failed to update base reference', e);
            toast.error('Falha ao atualizar referência');
        },
    });
    const savingReference = saveReferenceMutation.isPending;

    const monetaryMutation = useMutation({
        mutationFn: async ({ columnId, checked }: { columnId: number; checked: boolean }) => {
            const resp = await setBaseColumnMonetary(numId, columnId, checked ? 1 : 0);
            return { columnId, patch: (resp.data?.data ?? {}) as Partial<BaseColumn> };
        },
        onSuccess: ({ columnId, patch }) => {
            queryClient.setQueryData<BaseColumn[]>(baseColumnsQueryKey(numId), (prev) =>
                (prev ?? []).map((p) => (p.id === columnId ? { ...p, ...patch } : p)));
            toast.success('Atualizado');
        },
        onError: (err) => {
            console.error('Failed to update column monetary flag', err);
            toast.error('Falha ao atualizar coluna');
        },
    });
    const savingMonetary = monetaryMutation.isPending;

    // Polling manual de job de coluna derivada: acompanha progresso de um job específico
    // (não é fetching de lista), por isso permanece fora do react-query.
    const pollDerivedColumnJob = useCallback((jobBaseId: number, jobId: number, op: string) => {
        const pollInterval = 2000;
        const maxConsecutiveErrors = 5;
        const jobKey = `${jobBaseId}-${op}`;
        let consecutiveErrors = 0;
        const removeJobFromTracking = () => {
            setDerivedColumnJobs(prev => {
                const updated = { ...prev };
                delete updated[jobKey];
                return updated;
            });
        };
        const poll = async () => {
            if (!isMountedRef.current) return;
            try {
                const resp = await getDerivedColumnJobStatus(jobBaseId, jobId);
                const job = resp.data.job;
                consecutiveErrors = 0;
                if (!isMountedRef.current) return;

                // Update state with job progress
                setDerivedColumnJobs(prev => ({
                    ...prev,
                    [jobKey]: {
                        jobId,
                        baseId: jobBaseId,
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
                    // Remove from tracking after a short delay
                    scheduleJobTimeout(removeJobFromTracking, 3000);
                    invalidateBaseDetail();
                    return;
                }
                if (job.status === 'FAILED') {
                    toast.error(`Falha ao criar coluna ${op}: ${job.error || 'Erro desconhecido'}`);
                    // Remove from tracking after a short delay
                    scheduleJobTimeout(removeJobFromTracking, 5000);
                    return;
                }
                scheduleJobTimeout(poll, pollInterval);
            } catch (e) {
                console.error('Error polling derived column job', e);
                consecutiveErrors += 1;
                if (consecutiveErrors >= maxConsecutiveErrors) {
                    if (isMountedRef.current) {
                        toast.error(`Falha ao acompanhar o job da coluna ${op}. Recarregue a página para verificar o status.`);
                        removeJobFromTracking();
                    }
                    return;
                }
                scheduleJobTimeout(poll, pollInterval * 2);
            }
        };
        poll();
    }, [invalidateBaseDetail, scheduleJobTimeout]);

    const createColumnMutation = useMutation({
        mutationFn: ({ sourceColumn, op }: { sourceColumn: string; op: DerivedOp }) =>
            createDerivedColumn(numId, sourceColumn, op),
    });
    const savingColumn = createColumnMutation.isPending;
    const { mutateAsync: createColumnAsync } = createColumnMutation;

    const handleCreateDerivedColumn = useCallback(async (op: DerivedOp, sourceColumn: string | null) => {
        if (!hasValidId) return toast.error('Base inválida');
        if (!sourceColumn) return toast.error(`Selecione a coluna de origem para ${op}`);
        const jobKey = `${numId}-${op}`;
        try {
            const resp = await createColumnAsync({ sourceColumn, op });
            if (resp.data.background) {
                // Track job in state for visual feedback
                setDerivedColumnJobs(prev => ({
                    ...prev,
                    [jobKey]: {
                        jobId: resp.data.jobId,
                        baseId: numId,
                        op,
                        status: 'RUNNING',
                        progress: 0,
                        processedRows: 0,
                        totalRows: resp.data.rowCount || 0
                    }
                }));
                toast.info(resp.data.message || 'Processamento iniciado em background');
                pollDerivedColumnJob(numId, resp.data.jobId, op);
            } else {
                toast.success(`Coluna ${resp.data.column} criada (${resp.data.rowsUpdated} linhas atualizadas)`);
                invalidateBaseDetail();
            }
        } catch (e) {
            console.error(`create ${op} failed`, e);
            toast.error(e instanceof Error && e.message ? e.message : `Falha ao criar coluna ${op}`);
        }
    }, [hasValidId, numId, createColumnAsync, pollDerivedColumnJob, invalidateBaseDetail]);

    return (
        <PageSkeletonWrapper loading={loading}>
            <div className="space-y-4">
                <Card>
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <CardTitle>Informações da Base</CardTitle>
                            <div className="flex items-center gap-2">
                                <Button variant="ghost" size="sm" onClick={() => navigate('/bases')}><ArrowLeft size={16} /> Voltar</Button>
                                <Button variant="destructive" size="sm" onClick={() => setDeleteDialogOpen(true)}><Trash size={16} /></Button>
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <div className="grid gap-4 md:grid-cols-4 mb-4">
                            <div className="rounded-lg border p-3 flex flex-col gap-2 bg-muted/20">
                                <p className="text-xs uppercase tracking-wide text-muted-foreground">Tipo</p>
                                <p className="font-medium text-base">{base?.tipo ?? '-'}</p>
                            </div>
                            <div className="rounded-lg border p-3 flex flex-col gap-2 bg-muted/20">
                                <p className="text-xs uppercase tracking-wide text-muted-foreground">Período</p>
                                <p className="font-medium text-base">{base?.periodo ?? '-'}</p>
                            </div>
                            <div className="rounded-lg border p-3 flex flex-col gap-2 bg-muted/20">
                                <p className="text-xs uppercase tracking-wide text-muted-foreground">Data de criação</p>
                                <p className="font-medium text-base">{formatDateOrDash(base?.created_at)}</p>
                            </div>
                            <div className="rounded-lg border p-3 flex flex-col gap-2 bg-muted/20">
                                <p className="text-xs uppercase tracking-wide text-muted-foreground">Tabela SQLite</p>
                                <p className="font-medium text-base">{base?.tabela_sqlite || '-'}</p>
                            </div>
                        </div>
                        <div className="flex flex-col md:flex-row gap-4">
                            <div className="flex-1 rounded-lg border p-4 bg-muted/20">
                                <p className="text-sm text-muted-foreground">Status</p>
                                <div className="mt-2 flex flex-wrap items-center gap-4">
                                    <div className="flex items-center gap-3">
                                        <div className="text-xs text-muted-foreground">Conversão</div>
                                        <StatusChip status={conversionMeta.chip} label={conversionMeta.label} />
                                    </div>

                                    <div className="flex items-center gap-3">
                                        <div className="text-xs text-muted-foreground">Ingestão</div>
                                        <StatusChip status={ingestMeta.chip} label={ingestMeta.label} />
                                    </div>

                                    {conversionError && <p className="w-full text-xs text-destructive break-words mt-2">{conversionError}</p>}
                                    {ingestError && <p className="w-full text-xs text-destructive break-words mt-2">{ingestError}</p>}
                                </div>
                            </div>

                            <div className="w-full md:w-2/4 rounded-lg border p-4 bg-muted/20">
                                <p className="text-sm text-muted-foreground mb-2">Modelo de referência (mesmo subtipo)</p>
                                {base?.tabela_sqlite ? (
                                    <div className="flex items-start md:items-center gap-3">
                                        <div className="flex-1 min-w-0">
                                            <div className=" w-full">
                                                <Select value={selectedReference ? String(selectedReference) : '__none'} onValueChange={(v) => setSelectedReference(v && v !== '__none' ? Number(v) : null)}>
                                                    <SelectTrigger>
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="__none">Nenhuma</SelectItem>
                                                        {referenceCandidates.map((r) => (
                                                            <SelectItem key={r.id} value={String(r.id)}>{`${r.nome} (${r.periodo || 'sem período'})`}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </div>
                                        </div>

                                        <div className="flex-shrink-0">
                                            <Button size="sm" onClick={() => saveReferenceMutation.mutate(selectedReference)} disabled={savingReference}>{savingReference ? 'Salvando...' : 'Salvar'}</Button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="text-xs text-muted-foreground">Ações de referência disponíveis após ingestão.</div>
                                )}
                            </div>
                        </div>


                    </CardContent>
                </Card>

                {base?.tabela_sqlite && !isIngestStatusActive(base) && <AvisosCard escopo="base" id={numId} />}

                {base?.tabela_sqlite && !isIngestStatusActive(base) && (
                    <ColunaValorCard baseId={numId} tipo={base.tipo} colunas={baseColumns} />
                )}

                <Card>
                    <CardHeader>
                        <CardTitle>Adicionar novas colunas</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-3">
                            <p className="text-sm text-muted-foreground">Para outras colunas além da coluna de valor. Aqui, INVERTER troca o sinal nos dois tipos de base.</p>
                            {/* Checkboxes moved inline with each derived-column row for better alignment */}

                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                                <div className="col-span-12 md:col-span-2 flex items-center">
                                    <label className="flex items-center gap-2">
                                        <Checkbox checked={newColsSelection.includes('ABS')} onCheckedChange={(v) => {
                                            const checked = v === true;
                                            setNewColsSelection((prev) => {
                                                if (checked) return Array.from(new Set([...prev, 'ABS']));
                                                return prev.filter(p => p !== 'ABS');
                                            });
                                        }} />
                                        <span className="text-sm">ABS</span>
                                    </label>
                                </div>

                                <div className="col-span-12 md:col-span-5">
                                    {Array.isArray(baseColumns) && baseColumns.length > 0 ? (
                                        <Select value={absSourceColumn ?? undefined} onValueChange={(v) => setAbsSourceColumn(!v || v === '__none' ? null : v)}>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Coluna origem (ABS)" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {baseColumns.map((c) => (
                                                    <SelectItem key={c.sqlite_name} value={c.sqlite_name}>{c.excel_name || c.sqlite_name}</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    ) : (
                                        <div className="text-xs text-muted-foreground">Carregue o preview para listar colunas</div>
                                    )}
                                </div>

                                <div className="col-span-12 md:col-span-5 flex items-center gap-2 justify-start">
                                    <Button
                                        onClick={() => handleCreateDerivedColumn('ABS', absSourceColumn)}
                                        disabled={
                                            !newColsSelection.includes('ABS') ||
                                            !absSourceColumn ||
                                            savingColumn ||
                                            (id != null && derivedColumnJobs[`${id}-ABS`]?.status === 'RUNNING')
                                        }
                                    >
                                        {id != null && derivedColumnJobs[`${id}-ABS`]?.status === 'RUNNING' ? (
                                            <>
                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                Processando...
                                            </>
                                        ) : (
                                            'Criar coluna'
                                        )}
                                    </Button>
                                    <Button variant="outline" onClick={() => { setNewColsSelection((prev) => prev.filter(p => p !== 'ABS')); setAbsSourceColumn(null); }}>Limpar</Button>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center pt-4">
                                <div className="col-span-12 md:col-span-2 flex items-center">
                                    <label className="flex items-center gap-2">
                                        <Checkbox checked={newColsSelection.includes('INVERTER')} onCheckedChange={(v) => {
                                            const checked = v === true;
                                            setNewColsSelection((prev) => {
                                                if (checked) return Array.from(new Set([...prev, 'INVERTER']));
                                                return prev.filter(p => p !== 'INVERTER');
                                            });
                                        }} />
                                        <span className="text-sm">INVERTER</span>
                                    </label>
                                </div>

                                <div className="col-span-12 md:col-span-5">
                                    {Array.isArray(baseColumns) && baseColumns.length > 0 ? (
                                        <Select value={inverterSourceColumn ?? undefined} onValueChange={(v) => setInverterSourceColumn(!v || v === '__none' ? null : v)}>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Coluna origem (INVERTER)" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {baseColumns.map((c) => (
                                                    <SelectItem key={c.sqlite_name} value={c.sqlite_name}>{c.excel_name || c.sqlite_name}</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    ) : (
                                        <div className="text-xs text-muted-foreground">Carregue o preview para listar colunas</div>
                                    )}
                                </div>

                                <div className="col-span-12 md:col-span-5 flex items-center gap-2 justify-start">
                                    <Button
                                        onClick={() => handleCreateDerivedColumn('INVERTER', inverterSourceColumn)}
                                        disabled={
                                            !newColsSelection.includes('INVERTER') ||
                                            !inverterSourceColumn ||
                                            savingColumn ||
                                            (id != null && derivedColumnJobs[`${id}-INVERTER`]?.status === 'RUNNING')
                                        }
                                    >
                                        {id != null && derivedColumnJobs[`${id}-INVERTER`]?.status === 'RUNNING' ? (
                                            <>
                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                Processando...
                                            </>
                                        ) : (
                                            'Criar coluna'
                                        )}
                                    </Button>
                                    <Button variant="outline" onClick={() => { setNewColsSelection((prev) => prev.filter(p => p !== 'INVERTER')); setInverterSourceColumn(null); }}>Limpar</Button>
                                </div>
                            </div>

                            {/* Progress indicators for running derived column jobs */}
                            {id && Object.entries(derivedColumnJobs).filter(([key]) => key.startsWith(`${id}-`)).length > 0 && (
                                <div className="space-y-3 pt-4 border-t mt-4">
                                    <p className="text-sm font-medium text-muted-foreground">Jobs em andamento</p>
                                    {Object.entries(derivedColumnJobs)
                                        .filter(([key]) => key.startsWith(`${id}-`))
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
                    </CardContent>
                </Card>

                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={setDeleteDialogOpen}
                    deleting={deleteMutation.isPending}
                    description="Deseja realmente deletar esta base? Esta ação removerá tabela e arquivos e não pode ser desfeita."
                    onConfirm={() => {
                        if (hasValidId) deleteMutation.mutate(numId);
                    }}
                />

                <Card>
                    <CardHeader>
                        <CardTitle>Preview dos Dados (50 primeiras linhas)</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {loading || previewLoading ? (
                            <div>Carregando preview...</div>
                        ) : preview ? (
                            <div className="rounded-md border overflow-auto" style={{ maxHeight: PREVIEW_CONTAINER_MAX_HEIGHT, maxWidth: PREVIEW_CONTAINER_MAX_WIDTH }}>
                                <table className="min-w-max text-sm">
                                    <thead className="border-b bg-muted/50">
                                        <tr>
                                            {preview.columns.map((col: string) => {
                                                const found = baseColumns.find(bc => bc.sqlite_name === col);
                                                const label = found ? (found.excel_name || col) : col;
                                                return (<th key={col} className="px-4 py-3 text-left font-medium">{label}</th>);
                                            })}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {Array.isArray(preview.rows) && preview.rows.length === 0 && (
                                            <tr><td className="p-4">Nenhuma linha</td></tr>
                                        )}
                                        {(Array.isArray(preview.rows) ? preview.rows : []).map((row: Record<string, unknown> | unknown[], idx: number) => {
                                            return (
                                                <tr key={idx} className="border-b hover:bg-muted/50 transition-colors">
                                                    {Array.isArray(row) ? (
                                                        row.map((cell, i: number) => (
                                                            <td key={i} className="px-4 py-3">{String(cell ?? '')}</td>
                                                        ))
                                                    ) : (
                                                        preview.columns.map((col: string) => (
                                                            <td key={col} className="px-4 py-3">{String(row[col] ?? '')}</td>
                                                        ))
                                                    )}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : base?.tabela_sqlite ? (
                            <div>Nenhum preview disponível para essa base.</div>
                        ) : (
                            <div className="text-sm text-muted-foreground">O preview será exibido assim que a ingestão terminar.</div>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Colunas da Base</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {Array.isArray(baseColumns) && baseColumns.length > 0 ? (
                            <div className="space-y-2">
                                {baseColumns.map((c) => (
                                    <div key={c.id} className="flex items-center justify-between border rounded p-2">
                                        <div>
                                            <div className="font-medium">{c.excel_name || c.sqlite_name}</div>
                                            <div className="text-xs text-muted-foreground">{c.sqlite_name} — index {c.col_index}</div>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <label className="flex items-center gap-2 text-sm">
                                                <Checkbox checked={Number(c.is_monetary) === 1} disabled={savingMonetary} onCheckedChange={(v) => {
                                                    if (!hasValidId || c.id == null) return;
                                                    monetaryMutation.mutate({ columnId: c.id, checked: v === true });
                                                }} />
                                                <span>Monetário</span>
                                            </label>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="text-sm text-muted-foreground">Nenhuma coluna registrada para essa base.</div>
                        )}
                    </CardContent>
                </Card>
            </div>
        </PageSkeletonWrapper>
    );
};

export default BaseDetails;
