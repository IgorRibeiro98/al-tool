import { useEffect, useMemo, useCallback } from 'react';
import type { FC } from 'react';
import { useNavigate } from "react-router-dom";
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchBases } from '@/services/baseService';
import { fetchConfigsConciliacao, fetchConfigsEstorno, fetchConfigsCancelamento, fetchConfigsMapeamento } from '@/services/configsService';
import { createConciliacao } from '@/services/conciliacaoService';

const MESSAGES = {
    LOAD_FAIL: 'Falha ao carregar dados iniciais',
    CREATE_SUCCESS: 'Conciliação criada com sucesso!',
    CREATE_FAIL: 'Falha ao criar conciliação',
} as const;

type ApiError = { response?: { data?: { error?: string; faltas?: string[] } }; message?: string };

const NewConciliacao: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const basesQuery = useQuery<Base[]>({
        queryKey: ['bases', { pageSize: 200 }],
        queryFn: async () => {
            const res = await fetchBases({ pageSize: 200 });
            return Array.isArray(res.data) ? res.data : res.data?.data ?? [];
        },
    });
    const configsQuery = useQuery<ConfigConciliacao[]>({
        queryKey: ['configsConciliacao'],
        queryFn: async () => (await fetchConfigsConciliacao()).data || [],
    });
    const estornosQuery = useQuery<ConfigEstorno[]>({
        queryKey: ['configsEstorno'],
        queryFn: async () => (await fetchConfigsEstorno()).data || [],
    });
    const cancelamentosQuery = useQuery<ConfigCancelamento[]>({
        queryKey: ['configsCancelamento'],
        queryFn: async () => (await fetchConfigsCancelamento()).data || [],
    });
    const mapConfigsQuery = useQuery<ConfigMapeamento[]>({
        queryKey: ['configsMapeamento'],
        queryFn: async () => (await fetchConfigsMapeamento()).data || [],
    });

    const bases = useMemo<Base[]>(() => basesQuery.data ?? [], [basesQuery.data]);
    const configs = useMemo<ConfigConciliacao[]>(() => configsQuery.data ?? [], [configsQuery.data]);
    const estornos = estornosQuery.data ?? [];
    const cancelamentos = cancelamentosQuery.data ?? [];
    const mapConfigs = mapConfigsQuery.data ?? [];

    const loading = basesQuery.isLoading || configsQuery.isLoading || estornosQuery.isLoading || cancelamentosQuery.isLoading || mapConfigsQuery.isLoading;
    const loadError = basesQuery.isError || configsQuery.isError || estornosQuery.isError || cancelamentosQuery.isError || mapConfigsQuery.isError;

    useEffect(() => {
        if (loadError) toast.error(MESSAGES.LOAD_FAIL);
    }, [loadError]);

    const schema = z.object({
        nome: z.string().min(1, { message: 'Nome é obrigatório' }),
        configConciliacaoId: z.number({ message: 'Configuração é obrigatória', invalid_type_error: 'Configuração é obrigatória' }).int().positive(),
        configEstornoId: z.number().int().positive().nullable().optional(),
        configCancelamentoId: z.number().int().positive().nullable().optional(),
        configMapeamentoId: z.number().int().positive().nullable().optional(),
        baseContabilId: z.number().int().positive().nullable().optional(),
        baseFiscalId: z.number().int().positive().nullable().optional(),
    }).refine((data) => {
        if (!data.baseContabilId || !data.baseFiscalId) return true;
        return data.baseContabilId !== data.baseFiscalId;
    }, {
        message: 'Bases contábil e fiscal devem ser diferentes',
        path: ['baseFiscalId'],
    });

    type FormValues = z.infer<typeof schema>;

    const form = useForm<FormValues>({
        resolver: zodResolver(schema),
        defaultValues: {
            nome: '',
            configConciliacaoId: undefined,
            configEstornoId: null,
            configCancelamentoId: null,
            configMapeamentoId: null,
            baseContabilId: null,
            baseFiscalId: null,
        },
    });

    const { control, watch } = form;
    const watchConciliacaoId = watch('configConciliacaoId');

    const selectedConciliacao = useMemo(() => configs.find((cfg) => cfg.id === watchConciliacaoId), [configs, watchConciliacaoId]);
    const contabilBases = useMemo(() => bases.filter((b) => b.tipo === 'CONTABIL'), [bases]);
    const fiscalBases = useMemo(() => bases.filter((b) => b.tipo === 'FISCAL'), [bases]);

    const configBaseContabil = useMemo(() => {
        if (!selectedConciliacao) return null;
        return bases.find((b) => b.id === selectedConciliacao.base_contabil_id) || null;
    }, [bases, selectedConciliacao]);

    const configBaseFiscal = useMemo(() => {
        if (!selectedConciliacao) return null;
        return bases.find((b) => b.id === selectedConciliacao.base_fiscal_id) || null;
    }, [bases, selectedConciliacao]);

    useEffect(() => {
        form.setValue('baseContabilId', null);
        form.setValue('baseFiscalId', null);
        form.setValue('configMapeamentoId', null);
    }, [watchConciliacaoId, form]);

    // NOTE: We intentionally allow selecting any mapping config regardless of currently selected bases.

    const formatBaseLabel = useCallback((base?: Base | null) => {
        if (!base) return '';
        const nome = base.nome && base.nome.trim().length > 0 ? base.nome.trim() : `Base ${base.id}`;
        return base.periodo ? `${nome} (${base.periodo})` : nome;
    }, []);

    const createMutation = useMutation({
        mutationFn: (payload: Parameters<typeof createConciliacao>[0]) => createConciliacao(payload),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['conciliacoes'] });
            toast.success(MESSAGES.CREATE_SUCCESS);
            navigate('/conciliacoes');
        },
        onError: (err: unknown) => {
            const e = err as ApiError;
            console.error('create conciliacao failed', err);
            toast.error(e?.response?.data?.error || MESSAGES.CREATE_FAIL);
        },
    });
    const submitting = createMutation.isPending;
    const faltas = (createMutation.error as ApiError | null)?.response?.data?.faltas ?? [];

    const onSubmit = (data: FormValues) => {
        createMutation.mutate({
            nome: data.nome,
            configConciliacaoId: Number(data.configConciliacaoId),
            configEstornoId: data.configEstornoId ? Number(data.configEstornoId) : null,
            configCancelamentoId: data.configCancelamentoId ? Number(data.configCancelamentoId) : null,
            configMapeamentoId: data.configMapeamentoId ? Number(data.configMapeamentoId) : null,
            baseContabilId: data.baseContabilId ? Number(data.baseContabilId) : null,
            baseFiscalId: data.baseFiscalId ? Number(data.baseFiscalId) : null,
        });
    };

    return (
        <PageSkeletonWrapper loading={loading}>
            <div className="space-y-6">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" onClick={() => navigate("/conciliacoes")}>
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold">Nova Conciliação</h1>
                        <p className="text-muted-foreground">Configure um novo job de conciliação</p>
                    </div>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Configuração do Job</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <Form {...form}>
                            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                                <FormField
                                    control={control}
                                    name="nome"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Nome do Job *</FormLabel>
                                            <FormControl>
                                                <Input placeholder="Ex: Conciliação Janeiro 2024" {...field} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                <FormField
                                    control={control}
                                    name="configConciliacaoId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Configuração de Conciliação *</FormLabel>
                                            <FormControl>
                                                <Select value={field.value ? String(field.value) : ''} onValueChange={(v) => field.onChange(v ? Number(v) : undefined)}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Selecione a configuração" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {configs.map((c) => (
                                                            <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                <FormField
                                    control={control}
                                    name="configEstornoId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Configuração de Estorno (Opcional)</FormLabel>
                                            <FormControl>
                                                <Select value={field.value != null ? String(field.value) : 'none'} onValueChange={(v) => field.onChange(v === 'none' ? null : Number(v))}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Nenhuma" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="none">Nenhuma</SelectItem>
                                                        {estornos.map((e) => (
                                                            <SelectItem key={e.id} value={String(e.id)}>{e.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                <FormField
                                    control={control}
                                    name="configCancelamentoId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Configuração de Cancelamento (Opcional)</FormLabel>
                                            <FormControl>
                                                <Select value={field.value != null ? String(field.value) : 'none'} onValueChange={(v) => field.onChange(v === 'none' ? null : Number(v))}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Nenhuma" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="none">Nenhuma</SelectItem>
                                                        {cancelamentos.map((c) => (
                                                            <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                <FormField
                                    control={control}
                                    name="configMapeamentoId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Configuração de Mapeamento (Opcional)</FormLabel>
                                            <FormControl>
                                                <Select value={field.value != null ? String(field.value) : 'none'} onValueChange={(v) => field.onChange(v === 'none' ? null : Number(v))}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Selecione o mapeamento" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="none">Nenhuma</SelectItem>
                                                        {mapConfigs.map((cfg) => (
                                                            <SelectItem key={cfg.id} value={String(cfg.id)}>{cfg.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                <FormField
                                    control={control}
                                    name="baseContabilId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Base Contábil (opcional)</FormLabel>
                                            <FormDescription>Selecione outra base contábil para reaproveitar esta configuração.</FormDescription>
                                            <FormControl>
                                                <Select value={field.value != null ? String(field.value) : 'config'} onValueChange={(v) => field.onChange(v === 'config' ? null : Number(v))} disabled={!selectedConciliacao}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Selecione uma base contábil" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="config" disabled={!selectedConciliacao}>
                                                            {configBaseContabil ? `Usar ${formatBaseLabel(configBaseContabil)} (configuração)` : 'Selecione uma configuração primeiro'}
                                                        </SelectItem>
                                                        {contabilBases.map((base) => (
                                                            <SelectItem key={base.id} value={String(base.id)}>{formatBaseLabel(base)}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                <FormField
                                    control={control}
                                    name="baseFiscalId"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>Base Fiscal (opcional)</FormLabel>
                                            <FormDescription>Troque a base fiscal utilizada neste job se necessário.</FormDescription>
                                            <FormControl>
                                                <Select value={field.value != null ? String(field.value) : 'config'} onValueChange={(v) => field.onChange(v === 'config' ? null : Number(v))} disabled={!selectedConciliacao}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Selecione uma base fiscal" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="config" disabled={!selectedConciliacao}>
                                                            {configBaseFiscal ? `Usar ${formatBaseLabel(configBaseFiscal)} (configuração)` : 'Selecione uma configuração primeiro'}
                                                        </SelectItem>
                                                        {fiscalBases.map((base) => (
                                                            <SelectItem key={base.id} value={String(base.id)}>{formatBaseLabel(base)}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />

                                {faltas.length > 0 && (
                                    <Alert variant="destructive">
                                        <AlertTriangle className="h-4 w-4" />
                                        <AlertTitle>A configuração não serve para estas bases</AlertTitle>
                                        <AlertDescription>
                                            <ul className="list-disc pl-4">
                                                {faltas.map((f) => <li key={f}>{f}</li>)}
                                            </ul>
                                        </AlertDescription>
                                    </Alert>
                                )}

                                <div className="flex gap-3 justify-end pt-4">
                                    <Button type="button" variant="outline" onClick={() => navigate("/conciliacoes")}>
                                        Cancelar
                                    </Button>
                                    <Button type="submit" disabled={submitting}>
                                        {submitting ? (
                                            <>
                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                Criando...
                                            </>
                                        ) : (
                                            'Criar Conciliação'
                                        )}
                                    </Button>
                                </div>
                            </form>
                        </Form>
                    </CardContent>
                </Card>
            </div>
        </PageSkeletonWrapper>
    );
};

export default NewConciliacao;
