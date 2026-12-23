import { useCallback, useMemo, useState } from 'react';
import type { FC } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

import { useBasesQuery, useBaseColumnsQuery } from '@/hooks/useBases';
import { MappingState, buildMappingState, serializeMappingState } from '@/lib/mappingUtils';

const schema = z.object({
    nome: z.string().min(1, { message: 'Nome é obrigatório' }),
    baseContabilId: z.number({ invalid_type_error: 'Selecione a base contábil' }).int().positive(),
    baseFiscalId: z.number({ invalid_type_error: 'Selecione a base fiscal' }).int().positive()
}).refine((data) => data.baseContabilId !== data.baseFiscalId, {
    message: 'Selecione bases diferentes',
    path: ['baseFiscalId']
});

export type MapeamentoFormValues = z.infer<typeof schema>;

export type MapeamentoPayload = {
    nome: string;
    base_contabil_id: number;
    base_fiscal_id: number;
    mapeamentos: Array<{ coluna_contabil: string; coluna_fiscal: string }>;
};

type MapeamentoFormProps = {
    defaultValues: { nome: string; baseContabilId?: number; baseFiscalId?: number };
    /** Config existente (Edit): mapeamentos originais aplicados enquanto as bases forem as originais. */
    initialConfig?: Pick<ConfigMapeamento, 'base_contabil_id' | 'base_fiscal_id' | 'mapeamentos'>;
    namePlaceholder: string;
    submitLabel: string;
    saving: boolean;
    onSubmit: (payload: MapeamentoPayload) => void | Promise<void>;
    onCancel: () => void;
};

type MappingRowProps = {
    column: string;
    target: string | null;
    baseAColumns: BaseColumn[];
    baseBColumns: BaseColumn[];
    onMappingChange: (column: string, target: string | null) => void;
};

const MappingRow: FC<MappingRowProps> = ({ column, target, baseAColumns, baseBColumns, onMappingChange }) => {
    const colInfo = baseAColumns.find((c) => c.sqlite_name === column);
    if (!colInfo) return null;
    return (
        <div className="grid gap-2 md:grid-cols-3 items-center">
            <div>
                <p className="text-sm font-medium">{colInfo.excel_name || colInfo.sqlite_name}</p>
                <p className="text-xs text-muted-foreground">{colInfo.sqlite_name}</p>
            </div>
            <div className="md:col-span-2">
                <Select
                    value={target ? String(target) : 'none'}
                    onValueChange={(val) => onMappingChange(column, val === 'none' ? null : val)}
                >
                    <SelectTrigger>
                        <SelectValue placeholder="Selecione a coluna fiscal" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="none">Sem correspondência</SelectItem>
                        {baseBColumns.map((col) => (
                            <SelectItem key={col.sqlite_name} value={col.sqlite_name}>
                                {col.excel_name || col.sqlite_name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
        </div>
    );
};

/**
 * Formulário compartilhado de configuração de mapeamento (New/Edit).
 * Linhas coluna_contabil ↔ coluna_fiscal derivadas das colunas das bases,
 * com overrides do usuário aplicados por cima (resetados na troca de base).
 */
const MapeamentoForm: FC<MapeamentoFormProps> = ({
    defaultValues,
    initialConfig,
    namePlaceholder,
    submitLabel,
    saving,
    onSubmit,
    onCancel,
}) => {
    const form = useForm<MapeamentoFormValues>({
        resolver: zodResolver(schema),
        defaultValues,
    });

    const watchBaseA = form.watch('baseContabilId');
    const watchBaseB = form.watch('baseFiscalId');

    const basesQuery = useBasesQuery();
    const bases = useMemo(() => basesQuery.data ?? [], [basesQuery.data]);
    const contabilBases = useMemo(() => bases.filter((b) => b.tipo === 'CONTABIL'), [bases]);
    const fiscalBases = useMemo(() => bases.filter((b) => b.tipo === 'FISCAL'), [bases]);

    const colsAQuery = useBaseColumnsQuery(watchBaseA);
    const colsBQuery = useBaseColumnsQuery(watchBaseB);
    const baseAColumns = useMemo(() => colsAQuery.data ?? [], [colsAQuery.data]);
    const baseBColumns = useMemo(() => colsBQuery.data ?? [], [colsBQuery.data]);
    const loadingCols = colsAQuery.isLoading || colsBQuery.isLoading;

    // Alterações manuais do usuário por cima do estado derivado.
    const [overrides, setOverrides] = useState<MappingState>({});

    const mappingState = useMemo<MappingState>(() => {
        if (!watchBaseA || !watchBaseB) return {};
        if (baseAColumns.length === 0 || baseBColumns.length === 0) return {};
        const existingPairs = initialConfig
            && watchBaseA === initialConfig.base_contabil_id
            && watchBaseB === initialConfig.base_fiscal_id
            ? initialConfig.mapeamentos || []
            : undefined;
        const built = buildMappingState(baseAColumns, baseBColumns, existingPairs);
        for (const [column, target] of Object.entries(overrides)) {
            if (column in built) built[column] = target;
        }
        return built;
    }, [watchBaseA, watchBaseB, baseAColumns, baseBColumns, initialConfig, overrides]);

    const handleMappingChange = useCallback((column: string, target: string | null) => {
        setOverrides((prev) => ({ ...prev, [column]: target }));
    }, []);

    const handleSubmit = form.handleSubmit(async (values) => {
        const serialized = serializeMappingState(mappingState);
        if (serialized.length === 0) {
            toast.error('Defina ao menos um mapeamento');
            return;
        }
        await onSubmit({
            nome: values.nome,
            base_contabil_id: values.baseContabilId,
            base_fiscal_id: values.baseFiscalId,
            mapeamentos: serialized,
        });
    });

    const mappingEntries = Object.entries(mappingState);
    const mappingEnabled = baseAColumns.length > 0 && baseBColumns.length > 0;

    return (
        <Card>
            <CardHeader>
                <CardTitle>Dados da Configuração</CardTitle>
            </CardHeader>
            <CardContent>
                <Form {...form}>
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <FormField
                            control={form.control}
                            name="nome"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Nome *</FormLabel>
                                    <FormControl><Input placeholder={namePlaceholder} {...field} /></FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <div className="grid gap-6 md:grid-cols-2">
                            <FormField
                                control={form.control}
                                name="baseContabilId"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Base Contábil *</FormLabel>
                                        <FormControl>
                                            <Select
                                                value={field.value ? String(field.value) : ''}
                                                onValueChange={(val) => {
                                                    field.onChange(val ? Number(val) : undefined);
                                                    setOverrides({});
                                                }}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Selecione a base contábil" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {contabilBases.map((base) => (
                                                        <SelectItem key={base.id} value={String(base.id)}>{base.nome ?? `Base ${base.id}`}</SelectItem>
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
                                        <FormLabel>Base Fiscal *</FormLabel>
                                        <FormControl>
                                            <Select
                                                value={field.value ? String(field.value) : ''}
                                                onValueChange={(val) => {
                                                    field.onChange(val ? Number(val) : undefined);
                                                    setOverrides({});
                                                }}
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Selecione a base fiscal" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {fiscalBases.map((base) => (
                                                        <SelectItem key={base.id} value={String(base.id)}>{base.nome ?? `Base ${base.id}`}</SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <div className="border rounded-lg p-4 space-y-4">
                            <div>
                                <h2 className="text-lg font-semibold">Mapeamento de Colunas</h2>
                                <p className="text-sm text-muted-foreground">Selecione as colunas fiscais correspondentes para cada coluna contábil.</p>
                            </div>
                            {!watchBaseA || !watchBaseB ? (
                                <p className="text-sm text-muted-foreground">Selecione as bases contábil e fiscal para configurar os mapeamentos.</p>
                            ) : loadingCols ? (
                                <p className="text-sm text-muted-foreground">Carregando colunas...</p>
                            ) : !mappingEnabled ? (
                                <p className="text-sm text-muted-foreground">Não foi possível carregar as colunas selecionadas.</p>
                            ) : (
                                <div className="space-y-3">
                                    {mappingEntries.map(([column, target]) => (
                                        <MappingRow
                                            key={column}
                                            column={column}
                                            target={target}
                                            baseAColumns={baseAColumns}
                                            baseBColumns={baseBColumns}
                                            onMappingChange={handleMappingChange}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="flex justify-end gap-3">
                            <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
                            <Button type="submit" disabled={!mappingEnabled || saving}>{saving ? 'Salvando...' : submitLabel}</Button>
                        </div>
                    </form>
                </Form>
            </CardContent>
        </Card>
    );
};

export default MapeamentoForm;
