import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useCallback, useMemo, useState } from "react";
import type { FC } from "react";
import PageSkeletonWrapper from "@/components/PageSkeletonWrapper";
import ConfirmDeleteDialog from "@/components/ConfirmDeleteDialog";
import { useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    fetchBaseSubtypes,
    createBaseSubtype,
    updateBaseSubtype,
    deleteBaseSubtype,
} from "@/services/baseService";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Form, FormItem, FormLabel, FormControl } from '@/components/ui/form';
import { Input } from '@/components/ui/input';

type SubtypeItem = { id: number; name: string; created_at?: string };

const SCOPE = 'ConfigSubtypes';

const SubtypeRow: FC<{
    item: SubtypeItem;
    onEdit: (it: SubtypeItem) => void;
    onRequestDelete: (id: number) => void;
}> = ({ item, onEdit, onRequestDelete }) => {
    return (
        <div className="flex items-center justify-between p-4 rounded-lg border hover:bg-muted/50 transition-colors">
            <div>
                <p className="font-medium">{item.name}</p>
            </div>

            <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => onEdit(item)}>
                    <Pencil className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" onClick={() => onRequestDelete(item.id)}>
                    <Trash2 className="h-4 w-4" />
                </Button>
            </div>
        </div>
    );
};

const ConfigSubtypes: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const subtypesQuery = useQuery<SubtypeItem[]>({
        queryKey: ['baseSubtypes'],
        queryFn: async () => {
            const res = await fetchBaseSubtypes();
            return res.data?.data ?? [];
        },
    });
    const items = useMemo(() => subtypesQuery.data ?? [], [subtypesQuery.data]);

    const [deletePending, setDeletePending] = useState<number | null>(null);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

    // dialog/form state
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<SubtypeItem | null>(null);

    const form = useForm<{ name: string }>({
        defaultValues: { name: '' },
    });

    const openCreateDialog = useCallback(() => {
        setEditing(null);
        form.reset({ name: '' });
        setDialogOpen(true);
    }, [form]);

    const openEditDialog = useCallback((it: SubtypeItem) => {
        setEditing(it);
        form.reset({ name: it.name });
        setDialogOpen(true);
    }, [form]);

    const saveMutation = useMutation({
        mutationFn: (values: { name: string }) => (editing ? updateBaseSubtype(editing.id, values) : createBaseSubtype(values)),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['baseSubtypes'] });
            toast.success(editing ? 'Subtipo atualizado' : 'Subtipo criado');
            setDialogOpen(false);
        },
        onError: (err) => {
            console.error(`${SCOPE} - save failed`, err);
            toast.error('Falha ao salvar subtipo');
        },
    });

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteBaseSubtype(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['baseSubtypes'] });
            toast.success('Subtipo removido');
        },
        onError: (err) => {
            console.error(`${SCOPE} - delete failed`, err);
            toast.error('Falha ao remover subtipo');
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
            setDeletePending(null);
        },
    });

    const requestDelete = useCallback((id: number) => {
        setDeletePending(id);
        setDeleteDialogOpen(true);
    }, []);

    return (
        <PageSkeletonWrapper loading={subtypesQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Subtipos de Base</h1>
                        <p className="text-muted-foreground">Gerencie subtipos que podem ser atribuídos às bases</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={openCreateDialog}>
                            <Plus className="mr-2 h-4 w-4" /> Novo Subtipo
                        </Button>
                        <Button variant="outline" onClick={() => navigate('/configs')}>Voltar</Button>
                    </div>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Subtipos Cadastrados</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {subtypesQuery.isError ? (
                                <div className="text-sm text-muted-foreground">Falha ao carregar subtipos</div>
                            ) : (
                                <>
                                    {items.map((it) => (
                                        <SubtypeRow key={it.id} item={it} onEdit={openEditDialog} onRequestDelete={requestDelete} />
                                    ))}
                                    {!items.length && <div className="text-sm text-muted-foreground">Nenhum subtipo cadastrado</div>}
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
                    description="Deseja realmente deletar este subtipo? Esta ação não pode ser desfeita."
                />

                {/* Create/Edit dialog */}
                <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{editing ? 'Editar Subtipo' : 'Novo Subtipo'}</DialogTitle>
                        </DialogHeader>

                        <Form {...form}>{/* react-hook-form provider */}
                            <form
                                onSubmit={form.handleSubmit((values) => saveMutation.mutate(values))}
                                className="space-y-4"
                            >
                                <FormItem>
                                    <FormLabel>Nome</FormLabel>
                                    <FormControl>
                                        <Input {...form.register('name', { required: true })} placeholder="Nome do subtipo" />
                                    </FormControl>
                                    {form.formState.errors.name && (
                                        <p className="text-sm font-medium text-destructive">Nome é obrigatório</p>
                                    )}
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

export default ConfigSubtypes;
