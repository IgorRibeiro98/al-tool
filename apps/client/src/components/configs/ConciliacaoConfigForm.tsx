import { useCallback, useMemo, useRef, useState } from 'react';
import type { FC, ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

import { fetchKeys } from '@/services/keysService';
import { fetchKeysPairs } from '@/services/keysPairsService';
import { useBasesQuery, useBaseColumnsQuery } from '@/hooks/useBases';
import { mapColumns } from '@/lib/columns';
import type { KeyDefinition, KeyPair, KeyRow } from '@/types/configs';

const formSchema = z.object({
    nome: z.string().min(1, 'Nome é obrigatório'),
    baseContabilId: z.string().min(1, 'Base contábil é obrigatória'),
    baseFiscalId: z.string().min(1, 'Base fiscal é obrigatória'),
    colunaConciliacaoContabil: z.string().min(1, 'Coluna de conciliação contábil é obrigatória'),
    colunaConciliacaoFiscal: z.string().min(1, 'Coluna de conciliação fiscal é obrigatória'),
    inverterSinal: z.boolean().default(false),
    diferencaImaterial: z.number().nullable().optional(),
});

export type ConciliacaoFormValues = z.infer<typeof formSchema>;

type KeyPayload = {
    ordem: number;
    key_identifier: string;
    keys_pair_id?: number;
    contabil_key_id?: number;
    fiscal_key_id?: number;
};

export type ConciliacaoConfigPayload = {
    nome: string;
    base_contabil_id: number | null;
    base_fiscal_id: number | null;
    keys: KeyPayload[];
    coluna_conciliacao_contabil: string;
    coluna_conciliacao_fiscal: string;
    inverter_sinal_fiscal: boolean;
    limite_diferenca_imaterial: number | null;
};

type ConciliacaoConfigFormProps = {
    defaultValues: ConciliacaoFormValues;
    defaultChaves: KeyRow[];
    submitLabel: string;
    saving: boolean;
    onSubmit: (payload: ConciliacaoConfigPayload) => void | Promise<void>;
    onCancel: () => void;
    /** Ações extras entre Salvar e Cancelar (ex.: botão Excluir no Edit). */
    extraActions?: ReactNode;
};

const getKeyDefColumns = (def?: KeyDefinition): string[] => {
    if (!def) return [];
    const cols = def.columns;
    if (!cols) return [];
    if (typeof cols === 'string') {
        try { return JSON.parse(cols); } catch { return []; }
    }
    return Array.isArray(cols) ? cols : [];
};

const KeyColumnsSummary: FC<{ contDef?: KeyDefinition; fiscDef?: KeyDefinition }> = ({ contDef, fiscDef }) => {
    const contCols = getKeyDefColumns(contDef);
    const fiscCols = getKeyDefColumns(fiscDef);
    return (
        <div>
            <div className="text-xs text-muted-foreground">Contábil: {contCols.join(', ') || '—'}</div>
            <div className="text-xs text-muted-foreground">Fiscal: {fiscCols.join(', ') || '—'}</div>
        </div>
    );
};

/**
 * Formulário compartilhado de configuração de conciliação (New/Edit).
 * As páginas cuidam apenas de queries/mutations; o payload sai pronto no onSubmit.
 */
const ConciliacaoConfigForm: FC<ConciliacaoConfigFormProps> = ({
    defaultValues,
    defaultChaves,
    submitLabel,
    saving,
    onSubmit,
    onCancel,
    extraActions,
}) => {
    const [chaves, setChaves] = useState<KeyRow[]>(defaultChaves);
    // Contador monotônico para ids de novas linhas (evita colisão ao remover/adicionar).
    const keyCounterRef = useRef(defaultChaves.length);

    const form = useForm<ConciliacaoFormValues>({
        resolver: zodResolver(formSchema),
        defaultValues,
    });

    const basesQuery = useBasesQuery();
    const bases = useMemo(() => basesQuery.data ?? [], [basesQuery.data]);

    const keysQuery = useQuery<KeyDefinition[]>({
        queryKey: ['keys'],
        queryFn: async () => {
            const r = await fetchKeys();
            return r.data?.data || r.data || [];
        },
    });
    const keysDefs = useMemo(() => keysQuery.data ?? [], [keysQuery.data]);

    const keysPairsQuery = useQuery<KeyPair[]>({
        queryKey: ['keysPairs'],
        queryFn: async () => {
            const r = await fetchKeysPairs();
            return r.data?.data || r.data || [];
        },
    });
    const keysPairs = useMemo(() => keysPairsQuery.data ?? [], [keysPairsQuery.data]);

    const watchBaseCont = useWatch({ control: form.control, name: 'baseContabilId' });
    const watchBaseFisc = useWatch({ control: form.control, name: 'baseFiscalId' });

    const colsContQuery = useBaseColumnsQuery(watchBaseCont ? Number(watchBaseCont) : null);
    const colsFiscQuery = useBaseColumnsQuery(watchBaseFisc ? Number(watchBaseFisc) : null);
    const colsContabeis = useMemo(() => mapColumns(colsContQuery.data ?? []), [colsContQuery.data]);
    const colsFiscais = useMemo(() => mapColumns(colsFiscQuery.data ?? []), [colsFiscQuery.data]);

    const addChave = useCallback(() => {
        setChaves((prev) => {
            const n = ++keyCounterRef.current;
            return [...prev, { id: `KEY_${n}`, key_identifier: `CHAVE_${n}`, mode: 'pair', keys_pair_id: null, contabil_key_id: null, fiscal_key_id: null, ordem: prev.length + 1 }];
        });
    }, []);

    const removeChave = useCallback((chaveId: string) => {
        setChaves((prev) => prev.filter((c) => c.id !== chaveId));
    }, []);

    const updateChave = useCallback((chaveId: string, patch: Partial<KeyRow>) => {
        setChaves((prev) => prev.map((c) => (c.id === chaveId ? { ...c, ...patch } : c)));
    }, []);

    const handleSubmit = form.handleSubmit(async (data) => {
        let payload: ConciliacaoConfigPayload;
        try {
            if (!chaves || chaves.length === 0) throw new Error('Adicione ao menos uma chave');
            const keysPayload = chaves.map((c, idx): KeyPayload => {
                const ordem = c.ordem ?? (idx + 1);
                const key_identifier = c.key_identifier || `CHAVE_${idx + 1}`;
                if (c.mode === 'pair') {
                    if (!c.keys_pair_id) throw new Error(`Chave ${key_identifier}: selecione um par de chaves`);
                    return { ordem, key_identifier, keys_pair_id: Number(c.keys_pair_id) };
                }
                if (!c.contabil_key_id || !c.fiscal_key_id) throw new Error(`Chave ${key_identifier}: selecione ambas as chaves (contábil e fiscal)`);
                return { ordem, key_identifier, contabil_key_id: Number(c.contabil_key_id), fiscal_key_id: Number(c.fiscal_key_id) };
            });
            payload = {
                nome: data.nome,
                base_contabil_id: Number(data.baseContabilId) || null,
                base_fiscal_id: Number(data.baseFiscalId) || null,
                keys: keysPayload,
                coluna_conciliacao_contabil: data.colunaConciliacaoContabil,
                coluna_conciliacao_fiscal: data.colunaConciliacaoFiscal,
                inverter_sinal_fiscal: !!data.inverterSinal,
                limite_diferenca_imaterial: data.diferencaImaterial ?? null,
            };
        } catch (err) {
            toast.error((err as Error).message);
            return;
        }
        await onSubmit(payload);
    });

    return (
        <Card>
            <CardHeader>
                <CardTitle>Informações da Configuração</CardTitle>
            </CardHeader>
            <CardContent>
                <Form {...form}>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <FormField
                            control={form.control}
                            name="nome"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Nome da Configuração</FormLabel>
                                    <FormControl>
                                        <Input placeholder="Ex: Conciliação Principal" {...field} />
                                    </FormControl>
                                    <FormDescription>Nome identificador da configuração</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="baseContabilId"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Base Contábil</FormLabel>
                                        <FormControl>
                                            <Select
                                                onValueChange={(val) => {
                                                    field.onChange(val);
                                                    // limpeza apenas na troca feita pelo usuário (não na carga inicial do edit)
                                                    form.setValue('colunaConciliacaoContabil', '');
                                                }}
                                                value={field.value ?? ''}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Selecione a base contábil" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {bases.filter((b) => b.tipo === 'CONTABIL').map((base) => (
                                                        <SelectItem key={String(base.id)} value={String(base.id)}>
                                                            {base.nome}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="baseFiscalId"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Base Fiscal</FormLabel>
                                        <FormControl>
                                            <Select
                                                onValueChange={(val) => {
                                                    field.onChange(val);
                                                    form.setValue('colunaConciliacaoFiscal', '');
                                                }}
                                                value={field.value ?? ''}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Selecione a base fiscal" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {bases.filter((b) => b.tipo === 'FISCAL').map((base) => (
                                                        <SelectItem key={String(base.id)} value={String(base.id)}>
                                                            {base.nome}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        {/* Chaves da Conciliação (seleção de chaves centrais ou pares) */}
                        <div>
                            <div className="mb-2 flex items-center justify-between">
                                <div>
                                    <FormLabel className="text-base">Chaves da Conciliação</FormLabel>
                                    <FormDescription>Selecione chaves centrais ou pares de chaves para usar na conciliação</FormDescription>
                                </div>
                                <div>
                                    <Button type="button" onClick={addChave}>Adicionar chave</Button>
                                </div>
                            </div>

                            <div className="space-y-4">
                                {chaves.map((c, idx) => (
                                    <Card key={c.id}>
                                        <CardHeader>
                                            <div className="flex items-center justify-between w-full">
                                                <CardTitle>{c.key_identifier || `CHAVE_${idx + 1}`}</CardTitle>
                                                <div className="flex gap-2">
                                                    <Input type="number" min={1} value={String(c.ordem ?? (idx + 1))} onChange={(e) => { const v = Number(e.target.value); updateChave(c.id, { ordem: e.target.value === '' || Number.isNaN(v) ? undefined : v }); }} className="w-20" />
                                                    {chaves.length > 1 && (
                                                        <Button variant="destructive" size="sm" onClick={() => removeChave(c.id)}>Remover</Button>
                                                    )}
                                                </div>
                                            </div>
                                        </CardHeader>
                                        <CardContent>
                                            <div className="grid md:grid-cols-3 gap-4">
                                                <div>
                                                    <FormLabel>Identificador</FormLabel>
                                                    <Input disabled value={c.key_identifier} onChange={(e) => updateChave(c.id, { key_identifier: e.target.value })} />
                                                </div>

                                                <div>
                                                    <FormLabel>Modo</FormLabel>
                                                    <Select onValueChange={(val) => updateChave(c.id, { mode: val as KeyRow['mode'] })} value={c.mode}>
                                                        <SelectTrigger>
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="pair">Par de chaves</SelectItem>
                                                            <SelectItem value="separate">Chaves separadas</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                </div>

                                                <div>
                                                    <FormLabel>Seleção</FormLabel>
                                                    {c.mode === 'pair' ? (
                                                        <div className="space-y-2">
                                                            <Select onValueChange={(val) => updateChave(c.id, { keys_pair_id: val ? Number(val) : null })} value={c.keys_pair_id ? String(c.keys_pair_id) : ''}>
                                                                <SelectTrigger>
                                                                    <SelectValue placeholder="Selecione um par de chaves" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {keysPairs.map((kp) => (
                                                                        <SelectItem key={String(kp.id)} value={String(kp.id)}>{kp.nome || `Par ${kp.id}`}</SelectItem>
                                                                    ))}
                                                                </SelectContent>
                                                            </Select>
                                                            {c.keys_pair_id && (() => {
                                                                const pair = keysPairs.find((p) => Number(p.id) === Number(c.keys_pair_id));
                                                                return (
                                                                    <KeyColumnsSummary
                                                                        contDef={keysDefs.find((k) => Number(k.id) === Number(pair?.contabil_key_id))}
                                                                        fiscDef={keysDefs.find((k) => Number(k.id) === Number(pair?.fiscal_key_id))}
                                                                    />
                                                                );
                                                            })()}
                                                        </div>
                                                    ) : (
                                                        <div className="space-y-2">
                                                            <Select onValueChange={(val) => updateChave(c.id, { contabil_key_id: val ? Number(val) : null })} value={c.contabil_key_id ? String(c.contabil_key_id) : ''}>
                                                                <SelectTrigger>
                                                                    <SelectValue placeholder="Selecione chave contábil" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {keysDefs.filter((k) => (k.base_tipo || '').toUpperCase() === 'CONTABIL').map((k) => (
                                                                        <SelectItem key={String(k.id)} value={String(k.id)}>{k.key_identifier || k.nome || `Key ${k.id}`}</SelectItem>
                                                                    ))}
                                                                </SelectContent>
                                                            </Select>

                                                            <Select onValueChange={(val) => updateChave(c.id, { fiscal_key_id: val ? Number(val) : null })} value={c.fiscal_key_id ? String(c.fiscal_key_id) : ''}>
                                                                <SelectTrigger>
                                                                    <SelectValue placeholder="Selecione chave fiscal" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {keysDefs.filter((k) => (k.base_tipo || '').toUpperCase() === 'FISCAL').map((k) => (
                                                                        <SelectItem key={String(k.id)} value={String(k.id)}>{k.key_identifier || k.nome || `Key ${k.id}`}</SelectItem>
                                                                    ))}
                                                                </SelectContent>
                                                            </Select>

                                                            <KeyColumnsSummary
                                                                contDef={keysDefs.find((k) => Number(k.id) === Number(c.contabil_key_id))}
                                                                fiscDef={keysDefs.find((k) => Number(k.id) === Number(c.fiscal_key_id))}
                                                            />
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="colunaConciliacaoContabil"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Coluna de Conciliação (Contábil)</FormLabel>
                                        <FormDescription>Coluna usada para comparar valores na base contábil</FormDescription>
                                        <FormControl>
                                            {colsContabeis.length > 0 ? (
                                                <Select onValueChange={field.onChange} value={field.value ?? ''}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Selecione a coluna de conciliação" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {colsContabeis.map((c) => (
                                                            <SelectItem key={c.index} value={c.sqlite || c.excel || c.index || ''}>{c.excel || c.sqlite || c.index}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            ) : (
                                                <Input placeholder="Escolha uma base contábil para carregar colunas" {...field} />
                                            )}
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="colunaConciliacaoFiscal"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Coluna de Conciliação (Fiscal)</FormLabel>
                                        <FormDescription>Coluna usada para comparar valores na base fiscal</FormDescription>
                                        <FormControl>
                                            {colsFiscais.length > 0 ? (
                                                <Select onValueChange={field.onChange} value={field.value ?? ''}>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder="Selecione a coluna de conciliação" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {colsFiscais.map((c) => (
                                                            <SelectItem key={c.index} value={c.sqlite || c.excel || c.index || ''}>{c.excel || c.sqlite || c.index}</SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            ) : (
                                                <Input placeholder="Escolha uma base fiscal para carregar colunas" {...field} />
                                            )}
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <FormField
                            control={form.control}
                            name="diferencaImaterial"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Diferença Imaterial (R$)</FormLabel>
                                    <FormControl>
                                        <Input type="number" step="0.01" min={0} placeholder="0" value={field.value === null || field.value === undefined ? '' : String(field.value)} onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))} />
                                    </FormControl>
                                    <FormDescription>Diferenças até este valor saem como Diferença Imaterial. Use 0 para não aceitar nenhuma.</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <FormField
                            control={form.control}
                            name="inverterSinal"
                            render={({ field }) => (
                                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4">
                                    <div className="space-y-0.5">
                                        <FormLabel className="text-base">Inverter Sinal</FormLabel>
                                        <FormDescription>Ligue quando a Base B traz os valores com sinal contrário ao da Base A.</FormDescription>
                                    </div>
                                    <FormControl>
                                        <Switch checked={!!field.value} onCheckedChange={field.onChange} />
                                    </FormControl>
                                </FormItem>
                            )}
                        />

                        <div className="flex gap-4">
                            <Button type="submit" disabled={saving}>{saving ? 'Salvando...' : submitLabel}</Button>
                            {extraActions}
                            <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
                        </div>
                    </form>
                </Form>
            </CardContent>
        </Card>
    );
};

export default ConciliacaoConfigForm;
