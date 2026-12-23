import { useEffect, useMemo } from 'react';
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchBases } from '@/services/baseService';
import { fetchConfigsConciliacao, fetchConfigsEstorno, fetchConfigsCancelamento, fetchConfigsMapeamento } from '@/services/configsService';
import { createConciliacao } from '@/services/conciliacaoService';
import SeletorDeBases from '@/components/SeletorDeBases';
import { ETAPAS, usaBaseContabil, usaBaseFiscal } from '@/lib/etapas';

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

    const idOpcional = z.number().int().positive().nullable();
    const schema = z.object({
        nome: z.string().min(1, { message: 'Nome é obrigatório' }),
        etapas: z.array(z.enum(['estorno', 'cancelamento', 'conciliacao'])),
        configConciliacaoId: idOpcional,
        configEstornoId: idOpcional,
        configCancelamentoId: idOpcional,
        configMapeamentoId: idOpcional,
        basesContabeis: z.array(z.number()),
        basesFiscais: z.array(z.number()),
    }).superRefine((data, ctx) => {
        const exigir = (etapa: EtapaConciliacao, campo: 'configConciliacaoId' | 'configEstornoId' | 'configCancelamentoId', nome: string) => {
            if (data.etapas.includes(etapa) && !data[campo]) {
                ctx.addIssue({ code: 'custom', path: [campo], message: `Escolha a configuração de ${nome} ou desmarque a etapa.` });
            }
        };
        exigir('conciliacao', 'configConciliacaoId', 'conciliação');
        exigir('estorno', 'configEstornoId', 'estorno');
        exigir('cancelamento', 'configCancelamentoId', 'cancelamento');
    });

    type FormValues = z.infer<typeof schema>;

    const form = useForm<FormValues>({
        resolver: zodResolver(schema),
        defaultValues: {
            nome: '',
            etapas: ['estorno', 'cancelamento', 'conciliacao'],
            configConciliacaoId: null,
            configEstornoId: null,
            configCancelamentoId: null,
            configMapeamentoId: null,
            basesContabeis: [],
            basesFiscais: [],
        },
    });

    const { control, watch } = form;
    const etapas = watch('etapas');
    const configConciliacaoId = watch('configConciliacaoId');
    const configEstornoId = watch('configEstornoId');
    const configCancelamentoId = watch('configCancelamentoId');
    const concilia = etapas.includes('conciliacao');

    const contabilBases = useMemo(() => bases.filter((b) => b.tipo === 'CONTABIL'), [bases]);
    const fiscalBases = useMemo(() => bases.filter((b) => b.tipo === 'FISCAL'), [bases]);

    // Sem base marcada, vale a da configuração: a de conciliação ou, sem ela, a da regra.
    const daConfiguracao = (id?: number | null) => {
        const base = bases.find((b) => b.id === id);
        if (!base) return null;
        const nome = base.nome?.trim() || `Base ${base.id}`;
        return base.periodo ? `${nome} (${base.periodo})` : nome;
    };
    const conciliacao = concilia ? configs.find((c) => c.id === configConciliacaoId) : undefined;
    const contabilPadrao = daConfiguracao(concilia
        ? conciliacao?.base_contabil_id : estornos.find((e) => e.id === configEstornoId)?.base_id);
    const fiscalPadrao = daConfiguracao(concilia
        ? conciliacao?.base_fiscal_id : cancelamentos.find((c) => c.id === configCancelamentoId)?.base_id);

    useEffect(() => {
        form.setValue('basesContabeis', []);
        form.setValue('basesFiscais', []);
        form.setValue('configMapeamentoId', null);
    }, [configConciliacaoId, form]);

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
            // As colunas que faltam aparecem no próprio formulário.
            if (!e?.response?.data?.faltas) toast.error(e?.response?.data?.error || MESSAGES.CREATE_FAIL);
        },
    });
    const submitting = createMutation.isPending;
    const faltas = (createMutation.error as ApiError | null)?.response?.data?.faltas ?? [];

    const onSubmit = (data: FormValues) => {
        const da = (etapa: EtapaConciliacao, id: number | null) => (data.etapas.includes(etapa) ? id : null);
        createMutation.mutate({
            nome: data.nome,
            etapas: data.etapas,
            configConciliacaoId: da('conciliacao', data.configConciliacaoId),
            configEstornoId: da('estorno', data.configEstornoId),
            configCancelamentoId: da('cancelamento', data.configCancelamentoId),
            configMapeamentoId: da('conciliacao', data.configMapeamentoId),
            basesContabeis: usaBaseContabil(data.etapas) ? data.basesContabeis : [],
            basesFiscais: usaBaseFiscal(data.etapas) ? data.basesFiscais : [],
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
                                    name="etapas"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>O que rodar?</FormLabel>
                                            <div className="grid gap-3 md:grid-cols-3">
                                                {ETAPAS.map((etapa) => (
                                                    <label key={etapa.id} className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
                                                        <Checkbox
                                                            className="mt-0.5"
                                                            checked={field.value.includes(etapa.id)}
                                                            onCheckedChange={() => field.onChange(field.value.includes(etapa.id)
                                                                ? field.value.filter((e) => e !== etapa.id)
                                                                : [...field.value, etapa.id])}
                                                        />
                                                        <span className="flex flex-col gap-1">
                                                            <span className="text-sm font-medium leading-none">{etapa.label}</span>
                                                            <span className="text-xs text-muted-foreground">{etapa.hint}</span>
                                                        </span>
                                                    </label>
                                                ))}
                                            </div>
                                        </FormItem>
                                    )}
                                />

                                {concilia && (
                                    <FormField
                                        control={control}
                                        name="configConciliacaoId"
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Configuração de Conciliação *</FormLabel>
                                                <Select value={field.value ? String(field.value) : ''} onValueChange={(v) => field.onChange(Number(v))}>
                                                    <FormControl>
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Selecione a configuração" />
                                                        </SelectTrigger>
                                                    </FormControl>
                                                    <SelectContent>
                                                        {configs.map((c) => (
                                                            <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                )}

                                {etapas.includes('estorno') && (
                                    <FormField
                                        control={control}
                                        name="configEstornoId"
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Configuração de Estorno *</FormLabel>
                                                <Select value={field.value ? String(field.value) : ''} onValueChange={(v) => field.onChange(Number(v))}>
                                                    <FormControl>
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Selecione a configuração" />
                                                        </SelectTrigger>
                                                    </FormControl>
                                                    <SelectContent>
                                                        {estornos.map((c) => (
                                                            <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                )}

                                {etapas.includes('cancelamento') && (
                                    <FormField
                                        control={control}
                                        name="configCancelamentoId"
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Configuração de Cancelamento *</FormLabel>
                                                <Select value={field.value ? String(field.value) : ''} onValueChange={(v) => field.onChange(Number(v))}>
                                                    <FormControl>
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Selecione a configuração" />
                                                        </SelectTrigger>
                                                    </FormControl>
                                                    <SelectContent>
                                                        {cancelamentos.map((c) => (
                                                            <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                )}

                                {concilia && (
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
                                )}

                                {usaBaseContabil(etapas) && (
                                    <FormField
                                        control={control}
                                        name="basesContabeis"
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Bases Contábeis</FormLabel>
                                                <FormDescription>
                                                    {field.value.length > 1
                                                        ? `${field.value.length} bases marcadas: serão conciliadas juntas, como uma só.`
                                                        : 'Marque mais de uma para juntar vários períodos.'}
                                                    {field.value.length === 0 && contabilPadrao && ` Sem marcar, usa ${contabilPadrao}, da configuração.`}
                                                </FormDescription>
                                                <SeletorDeBases bases={contabilBases} value={field.value} onChange={field.onChange} />
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                )}

                                {usaBaseFiscal(etapas) && (
                                    <FormField
                                        control={control}
                                        name="basesFiscais"
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Bases Fiscais</FormLabel>
                                                <FormDescription>
                                                    {field.value.length > 1
                                                        ? `${field.value.length} bases marcadas: serão conciliadas juntas, como uma só.`
                                                        : 'Marque mais de uma para juntar vários períodos.'}
                                                    {field.value.length === 0 && fiscalPadrao && ` Sem marcar, usa ${fiscalPadrao}, da configuração.`}
                                                </FormDescription>
                                                <SeletorDeBases bases={fiscalBases} value={field.value} onChange={field.onChange} />
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                )}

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

                                <div className="flex flex-wrap items-center gap-3 justify-end pt-4">
                                    {etapas.length === 0 && (
                                        <p className="text-sm text-muted-foreground">Marque ao menos uma etapa em "O que rodar?".</p>
                                    )}
                                    <Button type="button" variant="outline" onClick={() => navigate("/conciliacoes")}>
                                        Cancelar
                                    </Button>
                                    <Button type="submit" disabled={submitting || etapas.length === 0}>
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
