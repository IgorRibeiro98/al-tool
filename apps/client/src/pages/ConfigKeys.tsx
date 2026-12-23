import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useCallback, useMemo, useState } from 'react';
import type { FC } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Form, FormItem, FormLabel, FormControl } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { fetchKeys, createKey, updateKey, deleteKey } from '@/services/keysService';
import { useBasesQuery, useBaseColumnsQuery } from '@/hooks/useBases';
import type { KeyItem as KeyItemType, BaseColumn } from '@/types/keys';

type KeyItem = KeyItemType;

const SCOPE = 'ConfigKeys';

const KeyRowInner: FC<{ item: KeyItem; onEdit: (it: KeyItem) => void; onRequestDelete: (id?: number) => void }> = ({ item, onEdit, onRequestDelete }) => {
    return (
        <div className="flex items-center justify-between p-4 rounded-lg border hover:bg-muted/50 transition-colors">
            <div>
                <p className="font-medium">{item.nome}</p>
                <div className="text-sm text-muted-foreground">{item.base_tipo} {item.base_subtipo ? ` / ${item.base_subtipo}` : ''}</div>
                <div className="flex gap-2 mt-2 flex-wrap">
                    {(item.columns || []).map((c) => (
                        <span key={c} className="px-2 py-0.5 rounded bg-muted text-xs font-mono">{c}</span>
                    ))}
                </div>
            </div>

            <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" aria-label={`Editar ${item.nome}`} onClick={() => onEdit(item)}>
                    <Pencil className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" aria-label={`Remover ${item.nome}`} onClick={() => onRequestDelete(item.id)}>
                    <Trash2 className="h-4 w-4" />
                </Button>
            </div>
        </div>
    );
};

const KeyRow = React.memo(KeyRowInner);

const ConfigKeys: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const keysQuery = useQuery<KeyItem[]>({
        queryKey: ['keys'],
        queryFn: async () => {
            const res = await fetchKeys();
            return res.data.data ?? [];
        },
    });
    const items = useMemo(() => keysQuery.data ?? [], [keysQuery.data]);

    const basesQuery = useBasesQuery();
    const bases = useMemo(() => basesQuery.data ?? [], [basesQuery.data]);

    const [deletePending, setDeletePending] = useState<number | null>(null);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

    // dialog/form state
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<KeyItem | null>(null);
    const [selectedBaseId, setSelectedBaseId] = useState<number | null>(null);
    // colunas exibidas quando a chave em edição não tem base associada
    const [fallbackColumns, setFallbackColumns] = useState<BaseColumn[]>([]);
    const [colsSelectOpen, setColsSelectOpen] = useState(false);

    const baseColumnsQuery = useBaseColumnsQuery(selectedBaseId);
    const baseColumnsItems = useMemo<BaseColumn[]>(() => {
        if (!selectedBaseId) return fallbackColumns;
        return (baseColumnsQuery.data ?? [])
            .map((c) => ({ sqlite_name: String(c.sqlite_name), excel_name: c.excel_name ?? c.sqlite_name }))
            .filter((x) => x.sqlite_name);
    }, [selectedBaseId, fallbackColumns, baseColumnsQuery.data]);

    const form = useForm<KeyItem>({ defaultValues: { nome: '', descricao: '', base_id: undefined, base_tipo: 'CONTABIL', base_subtipo: null, columns: [] } });
    const watchedColumns = useWatch({ control: form.control, name: 'columns' }) as string[] | undefined;

    const openCreateDialog = useCallback(() => {
        setEditing(null);
        form.reset({ nome: '', descricao: '', base_tipo: null, base_subtipo: null, base_id: undefined, columns: [] });
        setSelectedBaseId(null);
        setFallbackColumns([]);
        setDialogOpen(true);
    }, [form]);

    const openEditDialog = useCallback((it: KeyItem) => {
        setEditing(it);
        // prefer the stored base_id; fallback: find a base that matches tipo/subtipo
        const matchById = it.base_id ? bases.find((b) => Number(b.id) === Number(it.base_id)) : undefined;
        const match = matchById ?? bases.find((b) => (b.tipo === it.base_tipo) && (String(b.subtype || '') === String(it.base_subtipo || '')));
        const baseId = match ? match.id : undefined;
        form.reset({ nome: it.nome, descricao: it.descricao ?? '', base_tipo: it.base_tipo ?? null, base_subtipo: it.base_subtipo ?? null, base_id: baseId, columns: it.columns ?? [] });
        setSelectedBaseId(baseId ?? null);
        // sem base associada: exibe as próprias colunas da chave
        setFallbackColumns(baseId ? [] : (it.columns ?? []).map((c) => ({ sqlite_name: String(c), excel_name: String(c) })));
        setDialogOpen(true);
    }, [form, bases]);

    const saveMutation = useMutation({
        mutationFn: (values: KeyItem) => (editing && editing.id ? updateKey(editing.id, values) : createKey(values)),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['keys'] });
            toast.success(editing && editing.id ? 'Chave atualizada' : 'Chave criada');
            setDialogOpen(false);
        },
        onError: (err) => {
            console.error(`${SCOPE} - save failed`, err);
            toast.error('Falha ao salvar chave');
        },
    });

    const handleSubmit = useCallback((values: KeyItem) => {
        // Validate that a base is selected and all columns belong to that base
        if (!selectedBaseId) {
            toast.error('Selecione uma base antes de salvar a chave');
            return;
        }
        const cols = Array.isArray(values.columns) ? values.columns : [];
        const invalid = cols.some((c) => !baseColumnsItems.some((b) => b.sqlite_name === c));
        if (invalid) {
            toast.error('Todas as colunas devem pertencer à base selecionada');
            return;
        }
        saveMutation.mutate(values);
    }, [selectedBaseId, baseColumnsItems, saveMutation]);

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteKey(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['keys'] });
            toast.success('Chave removida');
        },
        onError: (err) => {
            console.error(`${SCOPE} - delete failed`, err);
            toast.error((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Falha ao remover chave');
        },
        onSettled: () => {
            setDeletePending(null);
            setDeleteDialogOpen(false);
        },
    });

    const requestDelete = useCallback((id?: number) => {
        setDeletePending(id ?? null);
        setDeleteDialogOpen(true);
    }, []);

    return (
        <PageSkeletonWrapper loading={keysQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Chaves (Bases)</h1>
                        <p className="text-muted-foreground">Gerencie chaves reutilizáveis por tipo/subtipo de base</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={openCreateDialog}><Plus className="mr-2 h-4 w-4" /> Nova Chave</Button>
                        <Button variant="outline" onClick={() => navigate(-1)}>Voltar</Button>
                    </div>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Chaves Cadastradas</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {keysQuery.isError ? (
                                <div className="text-sm text-muted-foreground">Falha ao carregar chaves</div>
                            ) : (
                                <>
                                    {items.map((it) => (
                                        <KeyRow key={it.id} item={it} onEdit={openEditDialog} onRequestDelete={requestDelete} />
                                    ))}
                                    {!items.length && <div className="text-sm text-muted-foreground">Nenhuma chave cadastrada</div>}
                                </>
                            )}
                        </div>
                    </CardContent>
                </Card>

                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={(open) => {
                        setDeleteDialogOpen(open);
                        if (!open) setDeletePending(null);
                    }}
                    onConfirm={() => {
                        if (deletePending != null) deleteMutation.mutate(deletePending);
                    }}
                    deleting={deleteMutation.isPending}
                    description="Deseja realmente deletar esta chave? Esta ação não pode ser desfeita."
                />

                {/* Create/Edit dialog */}
                <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{editing ? 'Editar Chave' : 'Nova Chave'}</DialogTitle>
                        </DialogHeader>

                        <Form {...form}>
                            <form onSubmit={form.handleSubmit((values) => handleSubmit(values as KeyItem))} className="space-y-4">
                                <FormItem>
                                    <FormLabel>Nome</FormLabel>
                                    <FormControl>
                                        <Input {...form.register('nome', { required: true })} placeholder="Nome da chave" />
                                    </FormControl>
                                    {form.formState.errors.nome && (
                                        <p className="text-sm font-medium text-destructive">Nome é obrigatório</p>
                                    )}
                                </FormItem>

                                <FormItem>
                                    <FormLabel>Descrição</FormLabel>
                                    <FormControl>
                                        <Input {...form.register('descricao')} placeholder="Descrição (opcional)" />
                                    </FormControl>
                                </FormItem>

                                <FormItem>
                                    <FormLabel>Base (definirá Tipo / Subtipo)</FormLabel>
                                    <FormControl>
                                        <Select value={selectedBaseId === null || selectedBaseId === undefined ? '__NONE__' : String(selectedBaseId)} onValueChange={(v) => {
                                            const id = v === '__NONE__' ? undefined : Number(v);
                                            const normalized = id === undefined ? undefined : Number(id);
                                            setSelectedBaseId(normalized ?? null);
                                            setFallbackColumns([]);
                                            form.setValue('base_id', normalized);
                                            if (normalized) {
                                                const b = bases.find((x) => x.id === normalized);
                                                if (b) {
                                                    form.setValue('base_tipo', b.tipo);
                                                    form.setValue('base_subtipo', b.subtype || null);
                                                }
                                            } else {
                                                form.setValue('base_tipo', null);
                                                form.setValue('base_subtipo', null);
                                            }
                                        }}>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Selecionar base" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem key="__NONE__" value="__NONE__">Nenhuma</SelectItem>
                                                {bases.map((b) => <SelectItem key={b.id} value={String(b.id)}>{`${b.nome} — ${b.tipo}${b.subtype ? ` / ${b.subtype}` : ''}`}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </FormControl>
                                </FormItem>

                                <FormItem>
                                    <FormLabel>Colunas (componentes da chave)</FormLabel>
                                    <FormControl>
                                        <Select
                                            value={Array.isArray(form.getValues('columns')) && form.getValues('columns').length > 0 ? '__MULTI__' : '__NONE__'}
                                            open={colsSelectOpen}
                                            onOpenChange={setColsSelectOpen}
                                        >
                                            <SelectTrigger>
                                                <div className="min-h-[2.5rem] flex flex-wrap items-center gap-2 w-full">
                                                            {Array.isArray(watchedColumns) && watchedColumns.length > 0 ? (
                                                                (watchedColumns as string[]).map((c) => {
                                                                    const found = baseColumnsItems.find(b => b.sqlite_name === c);
                                                                    const label = found ? found.excel_name : String(c);
                                                                    return (<Badge key={c} variant="secondary" className="font-mono text-xs">{label}</Badge>);
                                                                })
                                                            ) : (
                                                                <span className="text-muted-foreground">{selectedBaseId ? 'Selecionar colunas' : 'Selecione uma base primeiro'}</span>
                                                            )}
                                                        </div>
                                            </SelectTrigger>
                                                    <SelectContent searchable={true}>
                                                        {baseColumnsItems.length === 0 ? (
                                                            <SelectItem value="__NONE__">Sem colunas</SelectItem>
                                                        ) : (
                                                            baseColumnsItems.map((col) => {
                                                                const cur = Array.isArray(form.getValues('columns')) ? (form.getValues('columns') as string[]) : [];
                                                                const checked = cur.includes(col.sqlite_name);
                                                                return (
                                                                    <SelectItem
                                                                        key={col.sqlite_name}
                                                                        value={col.sqlite_name}
                                                                        onMouseDown={(e: React.MouseEvent) => {
                                                                                // prevent the Radix select from performing the single-select behavior
                                                                                e.preventDefault();
                                                                                e.stopPropagation();
                                                                                const now = Array.isArray(form.getValues('columns')) ? (form.getValues('columns') as string[]) : [];
                                                                                if (now.includes(col.sqlite_name)) {
                                                                                    form.setValue('columns', now.filter((x) => x !== col.sqlite_name));
                                                                                } else {
                                                                                    form.setValue('columns', Array.from(new Set([...now, col.sqlite_name])));
                                                                                }
                                                                                // keep the select open by not toggling `colsSelectOpen` here
                                                                            }}
                                                                    >
                                                                        <div className="flex items-center gap-2">
                                                                            <input type="checkbox" readOnly checked={checked} className="h-4 w-4" onClick={(ev) => ev.stopPropagation()} />
                                                                            <span className="font-mono text-sm">{col.excel_name}</span>
                                                                        </div>
                                                                    </SelectItem>
                                                                );
                                                            })
                                                        )}
                                                    </SelectContent>
                                        </Select>
                                    </FormControl>
                                </FormItem>

                                <DialogFooter>
                                    <div className="flex gap-2">
                                        <Button variant="outline" type="button" onClick={() => setDialogOpen(false)}>Cancelar</Button>
                                        <Button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Salvando...' : 'Salvar'}</Button>
                                    </div>
                                </DialogFooter>
                            </form>
                        </Form>
                    </DialogContent>
                </Dialog>
            </div>
        </PageSkeletonWrapper>
    );
};

export default ConfigKeys;
