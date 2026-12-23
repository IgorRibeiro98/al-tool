import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Pencil, Trash2, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { fetchConfigsMapeamento, deleteConfigMapeamento } from '@/services/configsService';
import { useBasesQuery, useColumnsForBases } from '@/hooks/useBases';
import { buildBasesMap, formatColumnDisplay, type ColumnsMap } from '@/lib/columns';
import type { FC } from 'react';

const SCOPE = 'ConfigMapeamento';
const MSG_LOAD_FAILED = 'Falha ao carregar configurações de mapeamento';
const MSG_REMOVED = 'Configuração removida';

type MappingPair = { coluna_contabil: string; coluna_fiscal: string };
type ConfigMapeamentoItem = {
    id: number;
    nome?: string | null;
    base_contabil_id?: number | null;
    base_fiscal_id?: number | null;
    mapeamentos?: MappingPair[] | null;
};

const MapRow: FC<{
    config: ConfigMapeamentoItem;
    baseLabels: Record<number, string>;
    columnsByBase: Record<number, ColumnsMap>;
    onEdit: (id: number) => void;
    onRequestDelete: (id: number) => void;
}> = ({ config, baseLabels, columnsByBase, onEdit, onRequestDelete }) => {
    const mappedCount = config.mapeamentos?.length ?? 0;
    const preview = (config.mapeamentos ?? []).slice(0, 4);

    return (
        <div className="p-4 rounded-lg border hover:bg-muted/50 transition-colors">
            <div className="flex items-start justify-between gap-4">
                <div className="space-y-2">
                    <div className="flex items-center gap-2">
                        <Link2 className="h-4 w-4 text-muted-foreground" />
                        <p className="font-semibold text-lg">{config.nome}</p>
                    </div>
                    <div className="text-sm text-muted-foreground">
                        <span>Base Contábil: {baseLabels[Number(config.base_contabil_id)] ?? `#${config.base_contabil_id}`}</span>
                        <span className="mx-2">•</span>
                        <span>Base Fiscal: {baseLabels[Number(config.base_fiscal_id)] ?? `#${config.base_fiscal_id}`}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Badge variant="secondary">{mappedCount} colunas mapeadas</Badge>
                    </div>
                    {mappedCount > 0 && (
                        <div className="flex flex-wrap gap-2 mt-2">
                            {preview.map((pair) => (
                                <Badge key={`${pair.coluna_contabil}-${pair.coluna_fiscal}`} variant="outline" className="font-mono text-xs">
                                    {formatColumnDisplay(columnsByBase, config.base_contabil_id, pair.coluna_contabil)}
                                    {' → '}
                                    {formatColumnDisplay(columnsByBase, config.base_fiscal_id, pair.coluna_fiscal)}
                                </Badge>
                            ))}
                            {mappedCount > preview.length && <Badge variant="outline">+{mappedCount - preview.length}</Badge>}
                        </div>
                    )}
                </div>

                <div className="flex gap-2">
                    <Button variant="ghost" size="icon" onClick={() => onEdit(config.id)} aria-label="Editar">
                        <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => onRequestDelete(config.id)} aria-label="Excluir">
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>
        </div>
    );
};

const ConfigMapeamento: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const configsQuery = useQuery<ConfigMapeamentoItem[]>({
        queryKey: ['configsMapeamento'],
        queryFn: async () => {
            const res = await fetchConfigsMapeamento();
            return res.data ?? [];
        },
    });
    const configs = useMemo(() => configsQuery.data ?? [], [configsQuery.data]);

    const basesQuery = useBasesQuery();
    const basesMap = useMemo(() => buildBasesMap(basesQuery.data ?? []), [basesQuery.data]);

    const baseIds = useMemo(
        () => configs.flatMap((cfg) => [Number(cfg.base_contabil_id), Number(cfg.base_fiscal_id)]),
        [configs],
    );
    const { columnsByBase } = useColumnsForBases(baseIds);

    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteConfigMapeamento(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsMapeamento'] });
            toast.success(MSG_REMOVED);
        },
        onError: (err) => {
            console.error(`${SCOPE} - failed to delete mapping config`, err);
            toast.error('Falha ao excluir configuração');
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
            setPendingDeleteId(null);
        },
    });

    const requestDelete = useCallback((id: number) => {
        setPendingDeleteId(id);
        setDeleteDialogOpen(true);
    }, []);

    const handleEdit = useCallback((id: number) => navigate(`/configs/mapeamento/${id}`), [navigate]);

    return (
        <PageSkeletonWrapper loading={configsQuery.isLoading || basesQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Configurações de Mapeamento</h1>
                        <p className="text-muted-foreground">Gerencie os relacionamentos entre colunas contábeis e fiscais</p>
                    </div>
                    <Button onClick={() => navigate('/configs/mapeamento/new')}>
                        <Plus className="mr-2 h-4 w-4" />
                        Nova Configuração
                    </Button>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Configurações Cadastradas</CardTitle>
                    </CardHeader>
                    <CardContent>
                        {configsQuery.isError ? (
                            <div className="text-sm text-muted-foreground">{MSG_LOAD_FAILED}</div>
                        ) : configs.length === 0 ? (
                            <div className="text-sm text-muted-foreground">Nenhuma configuração cadastrada.</div>
                        ) : (
                            <div className="space-y-4">
                                {configs.map((config) => (
                                    <MapRow
                                        key={config.id}
                                        config={config}
                                        baseLabels={basesMap}
                                        columnsByBase={columnsByBase}
                                        onEdit={handleEdit}
                                        onRequestDelete={requestDelete}
                                    />
                                ))}
                            </div>
                        )}
                    </CardContent>
                </Card>

                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={(open) => {
                        setDeleteDialogOpen(open);
                        if (!open) setPendingDeleteId(null);
                    }}
                    onConfirm={() => {
                        if (pendingDeleteId != null) deleteMutation.mutate(pendingDeleteId);
                    }}
                    deleting={deleteMutation.isPending}
                    title="Excluir configuração?"
                    description="Essa ação removerá o mapeamento selecionado e não poderá ser desfeita."
                />
            </div>
        </PageSkeletonWrapper>
    );
};

export default ConfigMapeamento;
