import { useCallback, useMemo, useState } from 'react';
import type { FC } from 'react';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { Form, FormItem, FormLabel, FormControl } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useForm, useWatch } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchKeys } from '@/services/keysService';
import { fetchKeysPairs, createKeysPair, updateKeysPair, deleteKeysPair } from '@/services/keysPairsService';
import type { KeyItem } from '@/types/keys';
import type { KeyPair } from '@/types/configs';

type PairItem = KeyPair & { contabil_key?: KeyItem | null; fiscal_key?: KeyItem | null };

const KeysPairs: FC = () => {
    const queryClient = useQueryClient();

    const pairsQuery = useQuery<PairItem[]>({
        queryKey: ['keysPairs'],
        queryFn: async () => {
            const res = await fetchKeysPairs();
            return res.data?.data ?? res.data ?? [];
        },
    });
    const items = useMemo(() => pairsQuery.data ?? [], [pairsQuery.data]);

    const keysQuery = useQuery<KeyItem[]>({
        queryKey: ['keys'],
        queryFn: async () => {
            const res = await fetchKeys();
            return res.data?.data ?? res.data ?? [];
        },
    });
    const keys = useMemo(() => keysQuery.data ?? [], [keysQuery.data]);

    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<PairItem | null>(null);
    const [toDeleteId, setToDeleteId] = useState<number | null>(null);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

    const form = useForm<PairItem>({ defaultValues: { nome: '', descricao: '', contabil_key_id: undefined, fiscal_key_id: undefined } });
    const watchedContabil = useWatch({ control: form.control, name: 'contabil_key_id' }) as number | undefined;
    const watchedFiscal = useWatch({ control: form.control, name: 'fiscal_key_id' }) as number | undefined;

    const openCreate = useCallback(() => { setEditing(null); form.reset({ nome: '', descricao: '', contabil_key_id: undefined, fiscal_key_id: undefined }); setDialogOpen(true); }, [form]);
    const openEdit = useCallback((it: PairItem) => { setEditing(it); form.reset({ nome: it.nome, descricao: it.descricao ?? '', contabil_key_id: it.contabil_key_id, fiscal_key_id: it.fiscal_key_id }); setDialogOpen(true); }, [form]);

    const saveMutation = useMutation({
        mutationFn: (vals: PairItem) => (editing && editing.id ? updateKeysPair(editing.id, vals) : createKeysPair(vals)),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['keysPairs'] });
            toast.success(editing && editing.id ? 'Par atualizado' : 'Par criado');
            setDialogOpen(false);
        },
        onError: (err) => {
            console.error('KeysPairs - save failed', err);
            toast.error((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Falha ao salvar par de chaves');
        },
    });

    const handleSubmit = useCallback((vals: PairItem) => {
        if (!vals.contabil_key_id || !vals.fiscal_key_id) {
            toast.error('Selecione as chaves contábil e fiscal');
            return;
        }
        saveMutation.mutate(vals);
    }, [saveMutation]);

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteKeysPair(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['keysPairs'] });
            toast.success('Par removido');
        },
        onError: (err) => {
            console.error('KeysPairs - delete failed', err);
            toast.error((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Falha ao remover par');
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
            setToDeleteId(null);
        },
    });

    const requestDelete = useCallback((id?: number) => {
        if (!id) return;
        setToDeleteId(id);
        setDeleteDialogOpen(true);
    }, []);

    const contabilKeys = useMemo(() => keys.filter(k => (k.base_tipo || '').toUpperCase() === 'CONTABIL'), [keys]);
    const fiscalKeys = useMemo(() => keys.filter(k => (k.base_tipo || '').toUpperCase() === 'FISCAL'), [keys]);

    const resolvedItems = useMemo(() => items.map(it => ({
        ...it,
        contabil_key: keys.find(k => Number(k.id) === Number(it.contabil_key_id)) ?? null,
        fiscal_key: keys.find(k => Number(k.id) === Number(it.fiscal_key_id)) ?? null,
    })), [items, keys]);

    return (
        <PageSkeletonWrapper loading={pairsQuery.isLoading || keysQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Pares de Chaves (Conciliação)</h1>
                        <p className="text-muted-foreground">Gerencie pares contábil ↔ fiscal para uso em conciliações</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" /> Novo Par</Button>
                    </div>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Pares Cadastrados</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {pairsQuery.isError ? (
                                <div className="text-sm text-muted-foreground">Falha ao carregar pares de chaves</div>
                            ) : (
                                <>
                                    {resolvedItems.map((it) => (
                                        <div key={it.id} className="flex items-center justify-between p-4 rounded-lg border hover:bg-muted/50">
                                            <div>
                                                <div className="font-medium">{it.nome}</div>
                                                <div className="text-sm text-muted-foreground">{it.descricao}</div>
                                                <div className="text-sm mt-2">
                                                    <div><strong>Contábil:</strong> {it.contabil_key ? `${it.contabil_key.nome} — ${it.contabil_key.base_tipo}${it.contabil_key.base_subtipo ? ` / ${it.contabil_key.base_subtipo}` : ''}` : it.contabil_key_id}</div>
                                                    <div><strong>Fiscal:</strong> {it.fiscal_key ? `${it.fiscal_key.nome} — ${it.fiscal_key.base_tipo}${it.fiscal_key.base_subtipo ? ` / ${it.fiscal_key.base_subtipo}` : ''}` : it.fiscal_key_id}</div>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <Button variant="ghost" size="sm" aria-label={`Editar ${it.nome}`} onClick={() => openEdit(it)}><Pencil className="h-4 w-4" /></Button>
                                                <Button variant="ghost" size="sm" aria-label={`Remover ${it.nome}`} onClick={() => requestDelete(it.id)}><Trash2 className="h-4 w-4" /></Button>
                                            </div>
                                        </div>
                                    ))}
                                    {!items.length && <div className="text-sm text-muted-foreground">Nenhum par cadastrado</div>}
                                </>
                            )}
                        </div>
                    </CardContent>
                </Card>

                <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{editing ? 'Editar Par' : 'Novo Par'}</DialogTitle>
                        </DialogHeader>
                        <Form {...form}>
                            <form onSubmit={form.handleSubmit((v) => handleSubmit(v as PairItem))} className="space-y-4">
                                <FormItem>
                                    <FormLabel>Nome</FormLabel>
                                    <FormControl>
                                        <Input {...form.register('nome', { required: true })} placeholder="Nome do par" />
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
                                    <FormLabel>Chave Contábil</FormLabel>
                                    <FormControl>
                                        <Select value={watchedContabil ? String(watchedContabil) : '__NONE__'} onValueChange={(v) => form.setValue('contabil_key_id', v && v !== '__NONE__' ? Number(v) : undefined)}>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Selecione chave contábil" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="__NONE__">Nenhuma</SelectItem>
                                                {contabilKeys.map((k) => (
                                                    <SelectItem key={k.id} value={String(k.id)}>{`${k.nome} — ${k.base_tipo}${k.base_subtipo ? ` / ${k.base_subtipo}` : ''}`}</SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </FormControl>
                                </FormItem>

                                <FormItem>
                                    <FormLabel>Chave Fiscal</FormLabel>
                                    <FormControl>
                                        <Select value={watchedFiscal ? String(watchedFiscal) : '__NONE__'} onValueChange={(v) => form.setValue('fiscal_key_id', v && v !== '__NONE__' ? Number(v) : undefined)}>
                                            <SelectTrigger>
                                                <SelectValue placeholder="Selecione chave fiscal" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="__NONE__">Nenhuma</SelectItem>
                                                {fiscalKeys.map((k) => (
                                                    <SelectItem key={k.id} value={String(k.id)}>{`${k.nome} — ${k.base_tipo}${k.base_subtipo ? ` / ${k.base_subtipo}` : ''}`}</SelectItem>
                                                ))}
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

                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={(open) => {
                        setDeleteDialogOpen(open);
                        if (!open) setToDeleteId(null);
                    }}
                    onConfirm={() => {
                        if (toDeleteId != null) deleteMutation.mutate(toDeleteId);
                    }}
                    deleting={deleteMutation.isPending}
                    description="Deseja realmente deletar este par de chaves? Esta ação não pode ser desfeita."
                />
            </div>
        </PageSkeletonWrapper>
    );
};

export default KeysPairs;
