import { useState, useEffect } from 'react';
import type { FC } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRightLeft, Play, Download, RefreshCw, Search } from 'lucide-react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import { StatusChip } from '@/components/StatusChip';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import AvisosCard from '@/components/AvisosCard';
import { basesQueryKey } from '@/hooks/useBases';
import * as atribuicaoService from '@/services/atribuicaoService';
import { downloadFromResponse } from '@/lib/download';
import type { AtribuicaoRun } from '@/services/atribuicaoService';

const POLL_INTERVAL_MS = 2000;

const MESSAGES = {
    LOAD_FAIL: 'Falha ao carregar atribuição',
    START_SUCCESS: 'Execução iniciada',
    START_FAIL: 'Falha ao iniciar',
    EXPORT_SUCCESS: 'Download iniciado',
    EXPORT_PROCESSING: 'Aguarde o processamento...',
    EXPORT_FAIL: 'Falha ao exportar',
} as const;

const STATUS_LABELS: Record<string, string> = {
    CREATED: 'Pendente',
    PENDING: 'Na fila',
    RUNNING: 'Executando',
    DONE: 'Concluído',
    FAILED: 'Falhou',
};

const getStatusChip = (status?: string): 'pending' | 'running' | 'done' | 'failed' => {
    if (!status) return 'pending';
    const s = status.toUpperCase();
    if (s === 'DONE') return 'done';
    if (s === 'RUNNING') return 'running';
    if (s === 'FAILED') return 'failed';
    return 'pending';
};

type AtribuicaoResultRow = { id?: number | string } & Record<string, unknown>;

type AtribuicaoResults = {
    data?: AtribuicaoResultRow[];
    columns?: string[];
    totalPages?: number;
    total?: number;
};

const AtribuicaoDetails: FC = () => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [exportStatus, setExportStatus] = useState<'idle' | 'processing' | 'ready'>('idle');
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState('');
    // A busca só dispara no submit do formulário.
    const [submittedSearch, setSubmittedSearch] = useState('');

    const runId = id ? Number(id) : 0;

    const translatePipelineStage = (label?: string | null, stage?: string | null) => {
        // Map known internal stage labels to Portuguese translations
        const normalized = (label || stage || '') as string;
        if (!normalized) return '';
        if (normalized === 'created' || normalized === 'queued') return 'Pronto para iniciar';
        if (normalized === 'done') return 'Atribuição concluída';
        if (normalized === 'starting') return 'Iniciando';
        if (normalized === 'casando') return 'Procurando o par de cada linha';
        if (normalized === 'gravando') return 'Gravando na base de destino';
        if (normalized === 'finalizing') return 'Finalizando';
        return normalized;
    };

    const runQuery = useQuery<AtribuicaoRun>({
        queryKey: ['atribuicoes', runId],
        queryFn: async () => (await atribuicaoService.getRun(runId)).data,
        enabled: runId > 0,
        // Auto-refresh enquanto a execução está em andamento.
        refetchInterval: (query) => (atribuicaoService.isRunActive(query.state.data?.status) ? POLL_INTERVAL_MS : false),
    });
    const run = runQuery.data ?? null;
    const loading = runQuery.isLoading;

    useEffect(() => {
        if (runQuery.isError) {
            console.error('Failed to load run', runQuery.error);
            toast.error(MESSAGES.LOAD_FAIL);
        }
    }, [runQuery.isError, runQuery.error]);

    // Reseta status de exportação quando o run deixa de estar concluído
    useEffect(() => {
        if (!run || run.status !== 'DONE') {
            setExportStatus('idle');
        }
    }, [run]);

    // Faz polling do export apenas enquanto está processando
    const exportStatusQuery = useQuery<{ status?: string }>({
        queryKey: ['atribuicoes', runId, 'export'],
        queryFn: async () => (await atribuicaoService.getExportStatus(runId)).data,
        enabled: runId > 0 && exportStatus === 'processing',
        refetchInterval: exportStatus === 'processing' ? POLL_INTERVAL_MS : false,
    });

    useEffect(() => {
        if (exportStatus !== 'processing') return;
        if (exportStatusQuery.data?.status === 'ready') setExportStatus('ready');
        else if (exportStatusQuery.isError) setExportStatus('idle');
    }, [exportStatus, exportStatusQuery.data, exportStatusQuery.isError]);

    const resultsQuery = useQuery<AtribuicaoResults>({
        queryKey: ['atribuicoes', runId, 'results', { page, search: submittedSearch }],
        queryFn: async () => (await atribuicaoService.getResults(runId, page, 50, submittedSearch || undefined)).data,
        enabled: runId > 0 && run?.status === 'DONE',
        placeholderData: keepPreviousData,
    });
    const results = resultsQuery.data?.data ?? [];
    const columns = resultsQuery.data?.columns ?? [];
    const totalPages = resultsQuery.data?.totalPages ?? 0;
    const total = resultsQuery.data?.total ?? 0;
    const loadingResults = resultsQuery.isLoading;

    useEffect(() => {
        if (resultsQuery.isError) console.error('Failed to load results', resultsQuery.error);
    }, [resultsQuery.isError, resultsQuery.error]);

    const startMutation = useMutation({
        mutationFn: () => atribuicaoService.startRun(runId),
        onSuccess: async () => {
            toast.success(MESSAGES.START_SUCCESS);
            // As bases também: a atribuição escreve na de destino, e é a lista que diz que há uma em curso.
            await Promise.all([['atribuicoes'], basesQueryKey].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
        },
        onError: (err: unknown) => {
            const e = err as { response?: { data?: { error?: string } } };
            toast.error(e?.response?.data?.error || MESSAGES.START_FAIL);
        },
    });
    const starting = startMutation.isPending;

    // O GET de export também inicia a geração do arquivo quando ainda não existe
    const exportMutation = useMutation({
        mutationFn: async () => {
            const res = await atribuicaoService.getExportStatus(runId);
            if (res.data.status === 'ready') {
                const fileRes = await atribuicaoService.downloadExportFile(runId);
                return { status: 'ready' as const, fileRes };
            }
            return { status: 'processing' as const, data: res.data };
        },
        onSuccess: (result) => {
            if (result.status === 'ready') {
                setExportStatus('ready');
                downloadFromResponse(result.fileRes, run?.nome || undefined);
                toast.success(MESSAGES.EXPORT_SUCCESS);
            } else {
                // Evita reaproveitar um "ready" antigo em cache ao reiniciar o polling.
                queryClient.setQueryData(['atribuicoes', runId, 'export'], result.data);
                setExportStatus('processing');
                toast.info('Exportação iniciada', { description: MESSAGES.EXPORT_PROCESSING });
            }
        },
        onError: (err: unknown) => {
            const e = err as { response?: { data?: { error?: string } } };
            toast.error(e?.response?.data?.error || MESSAGES.EXPORT_FAIL);
        },
    });
    const exporting = exportMutation.isPending;

    const handleSearch = (e: React.FormEvent) => {
        e.preventDefault();
        setPage(1);
        setSubmittedSearch(search);
    };

    if (loading) {
        return <PageSkeletonWrapper loading={true}><div /></PageSkeletonWrapper>;
    }

    if (!run) {
        return (
            <div className="space-y-6">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" onClick={() => navigate('/atribuicoes')} aria-label="Voltar">
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <p className="text-muted-foreground">Atribuição não encontrada</p>
                </div>
            </div>
        );
    }

    const progress = run.pipeline_progress ?? 0;
    const canStart = run.status === 'CREATED' || run.status === 'FAILED';
    const canExport = run.status === 'DONE';

    // Display columns (prioritize important ones)
    const priorityCols = ['dest_row_id', 'orig_row_id', 'matched_key_identifier'];
    const otherCols = columns.filter(c => !priorityCols.includes(c) && c !== 'id' && c !== 'created_at' && c !== 'updated_at');
    const displayCols = [...priorityCols.filter(c => columns.includes(c)), ...otherCols].slice(0, 10);

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" onClick={() => navigate('/atribuicoes')} aria-label="Voltar">
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div className="flex items-center gap-3">
                        <ArrowRightLeft className="h-8 w-8 text-primary" />
                        <div>
                            <h1 className="text-3xl font-bold">{run.nome || `Atribuição #${run.id}`}</h1>
                            <p className="text-muted-foreground">
                                {translatePipelineStage(run.pipeline_stage_label, run.pipeline_stage) || 'Aguardando'}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <StatusChip
                        status={getStatusChip(run.status)}
                        label={STATUS_LABELS[run.status] || run.status}
                    />
                    {canStart && (
                        <Button onClick={() => startMutation.mutate()} disabled={starting}>
                            <Play className="h-4 w-4 mr-2" />
                            {starting ? 'Iniciando...' : 'Iniciar Execução'}
                        </Button>
                    )}
                    {canExport && (
                        <Button
                            variant="outline"
                            onClick={() => exportMutation.mutate()}
                            disabled={exporting || exportStatus === 'processing'}
                        >
                            <Download className="h-4 w-4 mr-2" />
                            {exporting
                                ? 'Exportando...'
                                : exportStatus === 'processing'
                                    ? 'Processando arquivo...'
                                    : exportStatus === 'ready'
                                        ? 'Baixar XLSX'
                                        : 'Exportar XLSX'}
                        </Button>
                    )}
                </div>
            </div>

            {/* Progress */}
            {run.status === 'RUNNING' && (
                <Card>
                    <CardContent className="pt-6">
                        <div className="space-y-2">
                            <div className="flex justify-between text-sm">
                                <span>{translatePipelineStage(run.pipeline_stage_label, run.pipeline_stage) || 'Processando...'}</span>
                                <span>{progress}%</span>
                            </div>
                            <Progress value={progress} className="h-2" />
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* Error */}
            {run.status === 'FAILED' && run.erro && (
                <Card className="border-destructive">
                    <CardContent className="pt-6">
                        <p className="text-destructive">Erro: {run.erro}</p>
                    </CardContent>
                </Card>
            )}

            {run.status === 'DONE' && <AvisosCard escopo="atribuicao" id={run.id} />}

            {/* Summary */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Configuração</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <p className="text-sm text-muted-foreground">Base Origem</p>
                                <p className="font-medium">{run.base_origem?.nome || `Base ${run.base_origem_id}`}</p>
                                <p className="text-xs text-muted-foreground">{run.base_origem?.tipo}</p>
                            </div>
                            <div>
                                <p className="text-sm text-muted-foreground">Base Destino</p>
                                <p className="font-medium">{run.base_destino?.nome || `Base ${run.base_destino_id}`}</p>
                                <p className="text-xs text-muted-foreground">{run.base_destino?.tipo}</p>
                            </div>
                        </div>
                        <div>
                            <p className="text-sm text-muted-foreground">Modo de Escrita</p>
                            <p className="font-medium">
                                {run.mode_write === 'ONLY_EMPTY' ? 'Somente se vazio' : 'Sobrescrever sempre'}
                            </p>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Colunas e Chaves</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div>
                            <p className="text-sm text-muted-foreground">Colunas Importadas</p>
                            <div className="flex flex-wrap gap-1 mt-1">
                                {(run.selected_columns || []).map((col) => (
                                    <Badge key={col} variant="outline">{col}</Badge>
                                ))}
                            </div>
                        </div>
                        <div>
                            <p className="text-sm text-muted-foreground">Chaves (por prioridade)</p>
                            <div className="flex flex-wrap gap-1 mt-1">
                                {(run.keys || []).map((k) => (
                                    <Badge key={k.id} variant="secondary">
                                        {k.key_identifier}: {k.keys_pair?.nome || `Par ${k.keys_pair_id}`}
                                    </Badge>
                                ))}
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Results */}
            {run.status === 'DONE' && (
                <Card>
                    <CardHeader>
                        <div className="flex items-center justify-between">
                            <div>
                                <CardTitle>Resultados</CardTitle>
                                <CardDescription>{total} registros encontrados</CardDescription>
                            </div>
                            <form onSubmit={handleSearch} className="flex items-center gap-2">
                                <Input
                                    placeholder="Buscar..."
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    className="w-48"
                                />
                                <Button type="submit" variant="outline" size="icon" aria-label="Buscar">
                                    <Search className="h-4 w-4" />
                                </Button>
                            </form>
                        </div>
                    </CardHeader>
                    <CardContent>
                        {loadingResults ? (
                            <div className="text-center py-8">
                                <RefreshCw className="h-6 w-6 animate-spin mx-auto text-muted-foreground" />
                            </div>
                        ) : results.length === 0 ? (
                            <p className="text-center py-8 text-muted-foreground">Nenhum resultado encontrado</p>
                        ) : (
                            <>
                                <div className="overflow-x-auto">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                {displayCols.map((col) => (
                                                    <TableHead key={col} className="whitespace-nowrap">{col}</TableHead>
                                                ))}
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {results.map((row, idx) => (
                                                <TableRow key={row.id || idx}>
                                                    {displayCols.map((col) => (
                                                        <TableCell key={col} className="whitespace-nowrap max-w-xs truncate">
                                                            {String(row[col] ?? '')}
                                                        </TableCell>
                                                    ))}
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                                {/* Pagination */}
                                {totalPages > 1 && (
                                    <div className="flex items-center justify-center gap-2 mt-4">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setPage(p => Math.max(1, p - 1))}
                                            disabled={page <= 1}
                                        >
                                            Anterior
                                        </Button>
                                        <span className="text-sm">
                                            Página {page} de {totalPages}
                                        </span>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                            disabled={page >= totalPages}
                                        >
                                            Próxima
                                        </Button>
                                    </div>
                                )}
                            </>
                        )}
                    </CardContent>
                </Card>
            )}
        </div>
    );
};

export default AtribuicaoDetails;
