import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectValue } from "@/components/ui/select";
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { StatusChip } from "@/components/StatusChip";
import { ArrowLeft, ChevronDown, Download, Trash, X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useEffect, useState, useRef } from 'react';
import type { FC } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import { getConciliacao, fetchConciliacaoResultado, exportConciliacao, deleteConciliacao, downloadConciliacaoFile } from '@/services/conciliacaoService';
import type { ExportSheet } from '@/services/conciliacaoService';
import { downloadFromResponse } from '@/lib/download';
import { getExportStatusLabel, isExportStatusActive, isExportStatusDone, isExportStatusFailed, shouldPollJob } from '@/lib/conciliacaoStatus';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import AvisosCard from '@/components/AvisosCard';
import { etapasLabel, usaBaseContabil, usaBaseFiscal } from '@/lib/etapas';

const POLL_INTERVAL_MS = 5000;
const TODAS_AS_CHAVES = '__chaves__';

// Planilhas que o usuário pode escolher exportar. O Comparativo é a entrega principal
// (A empilhada sobre B); as bases individuais são pesadas em conciliações fiscais grandes.
const EXPORT_SHEETS: Array<{ key: ExportSheet; label: string; hint: string }> = [
    { key: 'comparativo', label: 'Comparativo', hint: 'A e B empilhadas (principal)' },
    { key: 'base_a', label: 'Base A (contábil)', hint: 'Base contábil completa' },
    { key: 'base_b', label: 'Base B (fiscal)', hint: 'Base fiscal completa (mais pesada)' },
];

function formatCurrency(value: unknown): string {
    if (value == null || value === '') return '-';
    const n = Number(value);
    if (!Number.isFinite(n)) return '-';
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// a_values/b_values chegam como JSON em texto.
function lerValores(valores: ConciliacaoResultRow['a_values']): Record<string, unknown> {
    if (!valores) return {};
    if (typeof valores !== 'string') return valores;
    try {
        return JSON.parse(valores) as Record<string, unknown>;
    } catch {
        return {};
    }
}

const descreverBases = (bases?: BaseDoJob[]) =>
    (bases ?? []).map((b) => (b.periodo ? `${b.nome} (${b.periodo})` : b.nome)).join(', ') || '-';

type ConciliacaoMetrics = {
    totalRows?: number | string | null;
    byStatus?: Array<{ status?: string | null; count?: number | string | null }>;
    byGroup?: Array<{ grupo?: string | null; count?: number | string | null }>;
};

type ConciliacaoDetailsData = {
    job: JobConciliacao | null;
    metrics: ConciliacaoMetrics | null;
};

const ConciliacaoDetails: FC = () => {
    const navigate = useNavigate();
    const { id } = useParams();
    const queryClient = useQueryClient();
    const jobId = Number(id);
    const hasValidId = Number.isFinite(jobId) && jobId > 0;

    const [statusFilter, setStatusFilter] = useState<string | null | undefined>(undefined);
    const [searchTerm, setSearchTerm] = useState<string>('');
    const [selectedSearchColumn, setSelectedSearchColumn] = useState<string>(TODAS_AS_CHAVES);
    // A busca só dispara no botão/Enter: o que vai para a query é o par "submitted".
    const [submittedSearch, setSubmittedSearch] = useState<string>('');
    const [submittedSearchColumn, setSubmittedSearchColumn] = useState<string>(TODAS_AS_CHAVES);
    const [page, setPage] = useState<number>(1);
    const [pageSize] = useState<number>(50);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [selectedSheets, setSelectedSheets] = useState<ExportSheet[]>(['comparativo', 'base_a', 'base_b']);
    const lastNotifiedExportStatusRef = useRef<string | null | undefined>(undefined);

    const toggleSheet = (key: ExportSheet) => {
        setSelectedSheets((prev) => (prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]));
    };

    const jobQuery = useQuery<ConciliacaoDetailsData>({
        queryKey: ['conciliacoes', jobId],
        queryFn: async () => {
            const res = await getConciliacao(jobId);
            return { job: res.data.job ?? null, metrics: res.data.metrics ?? null };
        },
        enabled: hasValidId,
        // Polla enquanto o job processa ou há exportação em andamento.
        refetchInterval: (query) => {
            const jb = query.state.data?.job;
            if (!jb) return false;
            return (shouldPollJob(jb) || isExportStatusActive(jb.export_status)) ? POLL_INTERVAL_MS : false;
        },
    });
    const job = jobQuery.data?.job ?? null;
    const metrics = jobQuery.data?.metrics ?? null;

    // Sem conciliar, a base que nenhuma etapa usou não aparece.
    const etapas = job?.etapas ?? ['conciliacao'];
    const concilia = etapas.includes('conciliacao');
    const usaA = usaBaseContabil(etapas);
    const usaB = usaBaseFiscal(etapas);
    const variasBases = (job?.bases?.a.length ?? 0) > 1 || (job?.bases?.b.length ?? 0) > 1;
    const planilhas = EXPORT_SHEETS.filter((s) => (
        s.key === 'comparativo' ? concilia : s.key === 'base_a' ? usaA : usaB));
    const planilhasMarcadas = selectedSheets.filter((k) => planilhas.some((s) => s.key === k));

    useEffect(() => {
        if (jobQuery.isError) {
            console.error('getConciliacao failed', jobQuery.error);
            toast.error('Falha ao obter dados da conciliação');
        }
    }, [jobQuery.isError, jobQuery.error]);

    const exportMutation = useMutation({
        mutationFn: (sheets: ExportSheet[]) => exportConciliacao(jobId, sheets),
        onSuccess: async () => {
            toast.success('Exportação iniciada em background');
            await queryClient.invalidateQueries({ queryKey: ['conciliacoes', jobId] });
        },
        onError: (err) => {
            console.error('export failed', err);
            const axiosErr = err as { response?: { data?: { error?: string } } };
            toast.error(axiosErr?.response?.data?.error || 'Falha ao iniciar exportação');
        },
    });

    // Estado do export derivado do job (sem useState duplicado).
    const exportStatus = job?.export_status != null ? String(job.export_status) : null;
    const exportProgress = job?.export_progress != null ? Number(job.export_progress) : null;
    const exportFile = job?.arquivo_exportado ? String(job.arquivo_exportado) : null;
    const activeExport = isExportStatusActive(exportStatus);
    const exporting = activeExport || exportMutation.isPending;
    // Enquanto o backend ainda não refletiu o início, mostra o estágio inicial.
    const displayExportStatus = activeExport ? exportStatus : 'STARTING';
    const displayExportProgress = activeExport ? exportProgress : null;

    // Toast de conclusão/falha do export uma única vez, apenas na transição a partir de um status ativo.
    useEffect(() => {
        if (!job) return;
        const status = job.export_status != null ? String(job.export_status) : null;
        const prev = lastNotifiedExportStatusRef.current;
        if (prev === status) return;
        lastNotifiedExportStatusRef.current = status;
        const wasActive = prev !== undefined && isExportStatusActive(prev);
        if (!wasActive) return;
        // Concluído somente quando o status indica READY/DONE (o arquivo antigo pode continuar presente num re-export).
        if (isExportStatusDone(status)) {
            toast.success('Exportação concluída');
        } else if (isExportStatusFailed(status)) {
            toast.error('Exportação falhou', { description: job.erro || undefined });
        }
    }, [job]);

    const resultsQuery = useQuery<ConciliacaoResultado>({
        queryKey: ['conciliacoes', jobId, 'results', { page, statusFilter, search: submittedSearch, column: submittedSearchColumn }],
        queryFn: async () => {
            const res = await fetchConciliacaoResultado(jobId, page, pageSize, statusFilter, submittedSearch || undefined, submittedSearchColumn || undefined);
            return res.data;
        },
        // Durante a rodada o backend responde vazio: só busca depois que ela termina.
        enabled: hasValidId && !!job && !shouldPollJob(job),
        placeholderData: keepPreviousData,
    });
    const results = resultsQuery.data?.data ?? [];
    const totalPages = resultsQuery.data?.totalPages ?? 1;
    const loading = jobQuery.isLoading || resultsQuery.isLoading;
    const fetchingResults = resultsQuery.isFetching;

    useEffect(() => {
        if (resultsQuery.isError) {
            console.error('fetchConciliacaoResultado failed', resultsQuery.error);
            const msg = (resultsQuery.error as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(msg || 'Falha ao carregar resultados');
        }
    }, [resultsQuery.isError, resultsQuery.error]);

    const keyIds = resultsQuery.data?.keys ?? [];
    const searchColumns = resultsQuery.data?.searchColumns ?? [];
    const searchKeys = searchColumns.filter((c) => !c.id.startsWith('col:'));
    const searchBaseColumns = searchColumns.filter((c) => c.id.startsWith('col:'));
    // Sem chaves na conciliação isolada: o padrão passa a ser a primeira opção que existe.
    const colunaDaBusca = searchColumns.length === 0 || searchColumns.some((c) => c.id === selectedSearchColumn)
        ? selectedSearchColumn : searchColumns[0].id;
    const colunasDaLinha = resultsQuery.data?.rowColumns ?? [];
    const colunasExtras = concilia ? keyIds : [];
    const keyLabel = (k: string) => searchColumns.find((c) => c.id === k)?.label ?? k;

    const deleteMutation = useMutation({
        mutationFn: (jid: number) => deleteConciliacao(jid),
        onSuccess: () => {
            toast.success('Conciliação deletada');
            navigate('/conciliacoes');
        },
        onError: (e) => {
            console.error('Failed to delete conciliacao', e);
            toast.error('Falha ao deletar conciliação');
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
        },
    });

    const handleExport = () => {
        if (!hasValidId) return;
        if (planilhasMarcadas.length === 0) {
            toast.error('Selecione ao menos uma planilha para exportar');
            return;
        }
        exportMutation.mutate(planilhasMarcadas);
    };

    const handlePageChange = (newPage: number) => {
        setPage(newPage);
    };

    const handleSearch = () => {
        setPage(1);
        setSubmittedSearch(searchTerm.trim());
        setSubmittedSearchColumn(colunaDaBusca);
    };

    const clearSearch = () => {
        setPage(1);
        setSearchTerm('');
        setSubmittedSearch('');
    };

    // Valor legível da chave da linha (índice contábil/fiscal), no lugar do JSON cru de
    // a_values/b_values. Prioriza a chave que resolveu a conciliação (chave_valor); se não
    // resolveu (ex.: 03_Não Encontrado), usa a CHAVE_n da própria linha.
    const getRowKeyValue = (rowInput: ConciliacaoResultRow): string | null => {
        // Linhas de resultado carregam colunas dinâmicas (CHAVE_n, key_id, chave_valor)
        // além do shape declarado em ConciliacaoResultRow.
        const row = rowInput as unknown as Record<string, unknown>;
        if (row?.chave_valor != null && row.chave_valor !== '') return String(row.chave_valor);
        const byKeyId = row?.key_id ? row[String(row.key_id)] : null;
        if (byKeyId != null && byKeyId !== '') return String(byKeyId);
        const firstKey = Object.keys(row || {}).find((k) => /^CHAVE_\d+/.test(k) && row[k] != null && row[k] !== '');
        return firstKey ? String(row[firstKey]) : null;
    };

    // Mostra o índice de um lado só quando aquele lado tem linha (a_values p/ contábil,
    // b_values p/ fiscal); senão '-'.
    const displayIndice = (sideValues: unknown, row: ConciliacaoResultRow): string => {
        if (sideValues == null || sideValues === '') return '-';
        return getRowKeyValue(row) ?? '-';
    };

    const periodoDaLinha = (row: ConciliacaoResultRow): string => {
        const [unica] = (row.origem === 'A' ? job?.bases?.a : job?.bases?.b) ?? [];
        return row.periodo ?? row.base_de_origem ?? unica?.periodo ?? '-';
    };

    const getPageList = () => {
        const pages: Array<number | string> = [];
        const total = totalPages || 1;
        const maxButtons = 10; // total buttons shown (including first and last)

        if (total <= maxButtons) {
            for (let i = 1; i <= total; i++) pages.push(i);
            return pages;
        }

        pages.push(1);

        // compute a sliding window of middle pages (reserve first + last + possible ellipses)
        const middleCount = maxButtons - 2; // exclude first and last
        let start = Math.max(2, page - Math.floor((middleCount - 1) / 2));
        let end = start + middleCount - 1;

        if (end >= total) {
            end = total - 1;
            start = Math.max(2, end - (middleCount - 1));
        }

        if (start > 2) pages.push('...');
        for (let i = start; i <= end; i++) pages.push(i);
        if (end < total - 1) pages.push('...');

        pages.push(total);
        return pages;
    };

    return (
        <PageSkeletonWrapper loading={loading}>
            <div className="space-y-6">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" onClick={() => navigate("/conciliacoes")}>
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div className="flex-1">
                        <h1 className="text-3xl font-bold">Detalhes da Conciliação</h1>
                        <p className="text-muted-foreground">{job?.nome ?? `Job ${id}`}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="flex items-center gap-2">
                            {job?.status === 'DONE' && (
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <Button variant="outline" disabled={exporting}>
                                            {exporting ? 'Exportando...' : 'Escolher planilhas'}
                                            <ChevronDown className="ml-2 h-4 w-4" />
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent align="end" className="w-72">
                                        <div className="space-y-1">
                                            <p className="text-sm font-medium">Planilhas para exportar</p>
                                            {concilia && (
                                                <>
                                                    <p className="text-xs text-muted-foreground">
                                                        Gerar só o Comparativo é bem mais rápido em bases fiscais grandes.
                                                    </p>
                                                    <p className="text-xs text-muted-foreground">
                                                        O valor da Base B sai com o sinal que faz a soma do Comparativo ser a diferença A − B.
                                                    </p>
                                                </>
                                            )}
                                        </div>
                                        <div className="mt-3 space-y-3">
                                            {planilhas.map((sheet) => (
                                                <label key={sheet.key} className="flex items-start gap-3 cursor-pointer">
                                                    <Checkbox
                                                        checked={selectedSheets.includes(sheet.key)}
                                                        onCheckedChange={() => toggleSheet(sheet.key)}
                                                        className="mt-0.5"
                                                    />
                                                    <span className="flex flex-col">
                                                        <span className="text-sm font-medium leading-none">{sheet.label}</span>
                                                        <span className="text-xs text-muted-foreground mt-0.5">{sheet.hint}</span>
                                                    </span>
                                                </label>
                                            ))}
                                        </div>
                                        <Button
                                            className="w-full mt-4"
                                            onClick={handleExport}
                                            disabled={exporting || planilhasMarcadas.length === 0}
                                        >
                                            <Download className="mr-2 h-4 w-4" />
                                            {exporting ? 'Exportando...' : 'Exportar'}
                                        </Button>
                                    </PopoverContent>
                                </Popover>
                            )}
                            {exportFile && !exporting && (
                                <Button
                                    onClick={async () => {
                                        if (!hasValidId) return;
                                        try {
                                            const res = await downloadConciliacaoFile(jobId);
                                            // Sem explicitName: o Content-Disposition do backend define o nome (com .zip).
                                            downloadFromResponse(res);
                                        } catch (err) {
                                            console.error('Falha ao baixar exportação', err);
                                            toast.error('Falha ao baixar exportação');
                                        }
                                    }}
                                >
                                    <Download className="mr-2 h-4 w-4" />
                                    Baixar
                                </Button>
                            )}

                            {/* inline small progress indicator */}
                            {exporting && (
                                <div className="w-48">
                                    <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                                        <div className="h-2 bg-primary transition-all" style={{ width: `${displayExportProgress ?? 4}%` }} />
                                    </div>
                                    <div className="text-xs text-muted-foreground mt-1">{getExportStatusLabel(displayExportStatus)} {displayExportProgress != null ? `— ${Math.round(displayExportProgress)}%` : ''}</div>
                                </div>
                            )}
                        </div>
                        <Button
                            variant="destructive"
                            size="icon"
                            aria-label="Excluir conciliação"
                            onClick={() => {
                                if (!hasValidId) return;
                                setDeleteDialogOpen(true);
                            }}
                        >
                            <Trash className="h-4 w-4" />
                        </Button>
                    </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                    <Card>
                        <CardHeader>
                            <CardTitle>Informações do Job</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div>
                                <p className="text-sm text-muted-foreground">Status</p>
                                <StatusChip status={job?.status ?? 'PENDING'} />
                            </div>
                            <div>
                                <p className="text-sm text-muted-foreground">Etapas executadas</p>
                                <p className="font-medium">{etapasLabel(etapas)}</p>
                            </div>
                            {usaA && (
                                <div>
                                    <p className="text-sm text-muted-foreground">Base A (contábil)</p>
                                    <p className="font-medium">{descreverBases(job?.bases?.a)}</p>
                                </div>
                            )}
                            {usaB && (
                                <div>
                                    <p className="text-sm text-muted-foreground">Base B (fiscal)</p>
                                    <p className="font-medium">{descreverBases(job?.bases?.b)}</p>
                                </div>
                            )}
                            {concilia && (
                                <div>
                                    <p className="text-sm text-muted-foreground">Mapeamento</p>
                                    <p className="font-medium">{job?.config_mapeamento_nome ?? (job?.config_mapeamento_id ? `#${job.config_mapeamento_id}` : 'Não aplicado')}</p>
                                </div>
                            )}
                            <div>
                                <p className="text-sm text-muted-foreground">Data de Criação</p>
                                <p className="font-medium">{job?.created_at ? new Date(job.created_at).toLocaleDateString('pt-BR') : '-'}</p>
                            </div>
                            <div>
                                <p className="text-sm text-muted-foreground">Data de Conclusão</p>
                                <p className="font-medium">{job?.updated_at ? new Date(job.updated_at).toLocaleDateString('pt-BR') : '-'}</p>
                            </div>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <CardTitle>Métricas</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="flex justify-between">
                                <span className="text-sm text-muted-foreground">Total de Registros</span>
                                <span className="font-bold">{metrics?.totalRows != null ? Number(metrics.totalRows).toLocaleString('pt-BR') : '-'}</span>
                            </div>

                            {/* breakdown by status */}
                            <div>
                                <p className="text-sm text-muted-foreground">Por Status</p>
                                {metrics?.byStatus && metrics.byStatus.length > 0 ? (
                                    metrics.byStatus.map((s) => (
                                        <div key={s.status ?? '__NULL__'} className="flex justify-between">
                                            <span className="text-sm">{s.status ?? 'Sem status'}</span>
                                            <span className="font-bold">{Number(s.count).toLocaleString('pt-BR')}</span>
                                        </div>
                                    ))
                                ) : (
                                    <div className="text-sm text-muted-foreground">Sem dados</div>
                                )}
                            </div>

                            {/* breakdown by group */}
                            <div>
                                <p className="text-sm text-muted-foreground">Por Grupo</p>
                                {metrics?.byGroup && metrics.byGroup.length > 0 ? (
                                    metrics.byGroup.map((g) => (
                                        <div key={g.grupo ?? '__NULL__'} className="flex justify-between">
                                            <span className="text-sm">{g.grupo ?? 'Sem grupo'}</span>
                                            <span className="font-bold">{Number(g.count).toLocaleString('pt-BR')}</span>
                                        </div>
                                    ))
                                ) : (
                                    <div className="text-sm text-muted-foreground">Sem dados</div>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                </div>

                {job?.status === 'DONE' && <AvisosCard escopo="conciliacao" id={jobId} />}

                <Card>
                    <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-4 w-full">
                            <CardTitle>Resultados da Conciliação</CardTitle>
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Select
                                        onValueChange={(v) => {
                                            if (v === '__ALL__') setStatusFilter(undefined);
                                            else if (v === '__NULL__') setStatusFilter(null);
                                            else setStatusFilter(v);
                                            setPage(1);
                                        }}
                                        value={statusFilter === undefined ? '__ALL__' : (statusFilter === null ? '__NULL__' : statusFilter)}
                                    >
                                        <SelectTrigger className="w-52">
                                            <SelectValue placeholder="Todos" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="__ALL__">Todos</SelectItem>
                                            {metrics?.byStatus && metrics.byStatus.map((s) => {
                                                const val = s.status != null ? String(s.status) : '__NULL__';
                                                const label = `${s.status ?? 'Sem status'} (${Number(s.count).toLocaleString('pt-BR')})`;
                                                return <SelectItem key={String(val)} value={val}>{label}</SelectItem>;
                                            })}
                                        </SelectContent>
                                    </Select>
                                    <Select
                                        onValueChange={(v) => setSelectedSearchColumn(v)}
                                        value={colunaDaBusca}
                                    >
                                        <SelectTrigger className="w-52" aria-label="Buscar em">
                                            <SelectValue placeholder="Buscar em" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {searchKeys.length > 0 && (
                                                <SelectGroup>
                                                    <SelectLabel>Buscar em</SelectLabel>
                                                    {searchKeys.map((c) => (
                                                        <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>
                                                    ))}
                                                </SelectGroup>
                                            )}
                                            {searchBaseColumns.length > 0 && (
                                                <SelectGroup>
                                                    <SelectLabel>Coluna da base</SelectLabel>
                                                    {searchBaseColumns.map((c) => (
                                                        <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>
                                                    ))}
                                                </SelectGroup>
                                            )}
                                        </SelectContent>
                                    </Select>

                                    <Input
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        placeholder={concilia ? 'Nota, chave, valor...' : 'Documento, nota...'}
                                        aria-label="Termo da busca"
                                        className="w-48"
                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSearch(); } }}
                                    />
                                    <Button size="sm" onClick={() => handleSearch()}>Buscar</Button>
                                    {submittedSearch && (
                                        <Button size="sm" variant="outline" onClick={clearSearch}>
                                            <X className="mr-1 h-4 w-4" />Limpar
                                        </Button>
                                    )}
                                </div>

                            </div>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <div className="rounded-md border overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead className="border-b bg-muted/50">
                                    <tr>
                                        {variasBases && <th className="px-4 py-3 text-left font-medium">Período</th>}
                                        {concilia && <th className="px-4 py-3 text-left font-medium">Índice Contábil</th>}
                                        {colunasDaLinha.map((c) => (
                                            <th key={c.id} className="px-4 py-3 text-left font-medium">{c.label}</th>
                                        ))}
                                        {usaA && <th className="px-4 py-3 text-right font-medium">Valor Contábil</th>}
                                        {concilia && (
                                            <>
                                                <th className="px-4 py-3 text-left font-medium">Índice Fiscal</th>
                                                <th className="px-4 py-3 text-right font-medium">Valor Fiscal</th>
                                                <th className="px-4 py-3 text-right font-medium">Diferença</th>
                                            </>
                                        )}
                                        {colunasExtras.map(k => (
                                            <th key={k} className="px-4 py-3 text-left font-medium">{keyLabel(k)}</th>
                                        ))}
                                        <th className="px-4 py-3 text-center font-medium">Status</th>
                                        <th className="px-4 py-3 text-center font-medium">Grupo</th>
                                        {concilia && <th className="px-4 py-3 text-center font-medium">Chave</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {results.map((row) => (
                                        <tr key={`${row.origem}-${row.row_id}`} className="border-b hover:bg-muted/50 transition-colors">
                                            {variasBases && (
                                                <td className="px-4 py-3 whitespace-nowrap" title={row.base_de_origem ?? undefined}>{periodoDaLinha(row)}</td>
                                            )}
                                            {concilia && <td className="px-4 py-3 font-mono">{displayIndice(row.a_values, row)}</td>}
                                            {colunasDaLinha.length > 0 && (() => {
                                                const valores = lerValores(row.origem === 'A' ? row.a_values : row.b_values);
                                                return colunasDaLinha.map((c) => (
                                                    <td key={c.id} className="px-4 py-3 font-mono">{String(valores[c.id] ?? '-')}</td>
                                                ));
                                            })()}
                                            {usaA && <td className="px-4 py-3 text-right font-mono">{formatCurrency(row.value_a)}</td>}
                                            {concilia && (
                                                <>
                                                    <td className="px-4 py-3 font-mono">{displayIndice(row.b_values, row)}</td>
                                                    <td className="px-4 py-3 text-right font-mono">{formatCurrency(row.value_b)}</td>
                                                    <td className="px-4 py-3 text-right font-mono">{row.chave_valor != null ? formatCurrency(row.difference) : '-'}</td>
                                                </>
                                            )}
                                            {colunasExtras.map(k => (
                                                <td key={k} className="px-4 py-3 font-mono">{row[k] ?? '-'}</td>
                                            ))}
                                            <td className="px-4 py-3 text-center">
                                                <StatusChip status={String(row.status ?? '').toLowerCase() || 'pending'} label={row.status || 'Sem status'} />
                                            </td>
                                            <td className="px-4 py-3 text-center font-mono">{row.grupo ?? '-'}</td>
                                            {concilia && <td className="px-4 py-3 text-center font-mono">{row.chave ? keyLabel(row.chave) : '-'}</td>}
                                        </tr>
                                    ))}
                                    {results.length === 0 && !fetchingResults && (
                                        <tr>
                                            <td colSpan={9 + colunasExtras.length + colunasDaLinha.length} className="px-4 py-8 text-center text-muted-foreground">
                                                {submittedSearch ? `Nenhuma linha encontrada para «${submittedSearch}»` : 'Nenhuma linha para mostrar'}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>

                        <div className="flex items-center justify-center mt-4">
                            <div className="flex items-center gap-3">
                                <button
                                    onClick={() => handlePageChange(Math.max(1, page - 1))}
                                    disabled={page <= 1 || fetchingResults}
                                    className="inline-flex items-center px-3 py-1 rounded-md border text-sm"
                                    aria-label="Página anterior"
                                >
                                    Anterior
                                </button>

                                <nav className="flex items-center gap-2" aria-label="Páginas">
                                    {getPageList().map((p, i) => (
                                        p === '...' ? (
                                            <span key={`dots-${i}`} className="px-2 text-sm text-muted-foreground">{p}</span>
                                        ) : (
                                            <button
                                                key={p}
                                                onClick={() => handlePageChange(Number(p))}
                                                className={`inline-flex items-center justify-center min-w-[44px] px-3 h-9 text-sm rounded-md border ${Number(p) === page ? 'bg-primary text-white' : 'bg-stone text-white-700'}`}
                                                aria-current={Number(p) === page ? 'page' : undefined}
                                                disabled={fetchingResults}
                                            >
                                                {p}
                                            </button>
                                        )
                                    ))}
                                </nav>

                                <button
                                    onClick={() => handlePageChange(Math.min(totalPages, page + 1))}
                                    disabled={page >= totalPages || fetchingResults}
                                    className="inline-flex items-center px-3 py-1 rounded-md border text-sm"
                                    aria-label="Próxima página"
                                >
                                    Próxima
                                </button>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={setDeleteDialogOpen}
                    onConfirm={() => {
                        if (!hasValidId || deleteMutation.isPending) return;
                        deleteMutation.mutate(jobId);
                    }}
                    deleting={deleteMutation.isPending}
                    description="Deseja realmente deletar esta conciliação e seus resultados? Esta ação não pode ser desfeita."
                />
            </div>
        </PageSkeletonWrapper>
    );
};

export default ConciliacaoDetails;
