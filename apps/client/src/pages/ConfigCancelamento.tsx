import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import type { FC } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import PageSkeletonWrapper from "@/components/PageSkeletonWrapper";
import ConfirmDeleteDialog from "@/components/ConfirmDeleteDialog";
import {
    fetchConfigsCancelamento,
    updateConfigCancelamento,
    deleteConfigCancelamento,
} from "@/services/configsService";
import { useBasesQuery, useColumnsForBases } from "@/hooks/useBases";
import { buildBasesMap, formatColumnDisplay, type ColumnsMap } from "@/lib/columns";
import { toast } from "sonner";

const SCOPE = "ConfigCancelamento";
const MSG_FAILED_LOAD = "Falha ao carregar configurações";
const MSG_UPDATED = "Configuração atualizada";
const MSG_REMOVED = "Configuração removida";

const configsQueryKey = ["configsCancelamento"] as const;

type CancelamentoConfig = {
    id: number;
    nome?: string | null;
    base_id?: number | null;
    coluna?: string | null;
    coluna_indicador?: string | null;
    valor_cancelado?: string | null;
    valorCancelado?: string | null;
    valor_nao_cancelado?: string | null;
    valorNaoCancelado?: string | null;
    ativa?: boolean;
    created_at?: string | null;
    updated_at?: string | null;
};

const ConfigRow: FC<{
    config: CancelamentoConfig;
    baseLabel?: string;
    columnsByBase: Record<number, ColumnsMap>;
    onToggleActive: (c: CancelamentoConfig) => void;
    onEdit: (id: number) => void;
    onRequestDelete: (id: number) => void;
}> = ({ config, baseLabel, columnsByBase, onToggleActive, onEdit, onRequestDelete }) => {
    const displayColumn = formatColumnDisplay(columnsByBase, config.base_id, config.coluna_indicador ?? config.coluna);
    const cancelledValue = config.valor_cancelado ?? config.valorCancelado ?? "-";
    const notCancelledValue = config.valor_nao_cancelado ?? config.valorNaoCancelado ?? "-";

    return (
        <div className="flex items-center justify-between p-4 rounded-lg border hover:bg-muted/50 transition-colors">
            <div className="flex-1 space-y-1">
                <p className="font-medium">{config.nome}</p>
                <div className="flex gap-4 text-sm text-muted-foreground">
                    <span>
                        Coluna: <span className="font-mono">{displayColumn}</span>
                    </span>
                    <span>
                        Cancelado: <span className="font-mono">{cancelledValue}</span>
                    </span>
                    <span>
                        Não Cancelado: <span className="font-mono">{notCancelledValue}</span>
                    </span>
                </div>
                <p className="text-sm text-muted-foreground">{baseLabel ?? String(config.base_id ?? "-")}</p>
            </div>

            <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                    <Switch checked={!!config.ativa} onCheckedChange={() => onToggleActive(config)} />
                    <span className="text-sm">{config.ativa ? "Ativa" : "Inativa"}</span>
                </div>
                <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={() => onEdit(config.id)}>
                        <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => onRequestDelete(config.id)}>
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>
        </div>
    );
};

const ConfigCancelamento: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);

    const configsQuery = useQuery<CancelamentoConfig[]>({
        queryKey: configsQueryKey,
        queryFn: async () => {
            const res = await fetchConfigsCancelamento();
            return res.data ?? [];
        },
    });

    const basesQuery = useBasesQuery();
    const configs = configsQuery.data ?? [];
    const basesMap = buildBasesMap(basesQuery.data ?? []);
    const { columnsByBase, isLoading: columnsLoading } = useColumnsForBases(configs.map((c) => Number(c.base_id)));

    useEffect(() => {
        if (configsQuery.isError || basesQuery.isError) {
            console.error(`${SCOPE} - failed to load data`, configsQuery.error ?? basesQuery.error);
            toast.error(MSG_FAILED_LOAD);
        }
    }, [configsQuery.isError, basesQuery.isError, configsQuery.error, basesQuery.error]);

    const toggleMutation = useMutation({
        mutationFn: (cfg: CancelamentoConfig) => updateConfigCancelamento(cfg.id, { ...cfg, ativa: !cfg.ativa }),
        onMutate: async (cfg) => {
            await queryClient.cancelQueries({ queryKey: configsQueryKey, exact: true });
            const previous = queryClient.getQueryData<CancelamentoConfig[]>(configsQueryKey);
            queryClient.setQueryData<CancelamentoConfig[]>(configsQueryKey, (cur) =>
                (cur ?? []).map((c) => (c.id === cfg.id ? { ...c, ativa: !c.ativa } : c))
            );
            return { previous };
        },
        onSuccess: () => {
            toast.success(MSG_UPDATED);
        },
        onError: (err, _cfg, context) => {
            if (context?.previous) queryClient.setQueryData(configsQueryKey, context.previous);
            console.error(`${SCOPE} - toggle failed`, err);
            toast.error("Falha ao atualizar configuração");
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: configsQueryKey, exact: true }),
    });

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteConfigCancelamento(id),
        onSuccess: (_res, id) => {
            queryClient.setQueryData<CancelamentoConfig[]>(configsQueryKey, (cur) => (cur ?? []).filter((c) => c.id !== id));
            toast.success(MSG_REMOVED);
        },
        onError: (err) => {
            console.error(`${SCOPE} - delete failed`, err);
            toast.error("Falha ao remover configuração");
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
            setPendingDeleteId(null);
            queryClient.invalidateQueries({ queryKey: configsQueryKey, exact: true });
        },
    });

    const requestDelete = (id: number) => {
        setPendingDeleteId(id);
        setDeleteDialogOpen(true);
    };

    const handleEdit = (id: number) => navigate(`/configs/cancelamento/${id}`);

    const loading = configsQuery.isLoading || basesQuery.isLoading || columnsLoading;

    return (
        <PageSkeletonWrapper loading={loading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Configuração de Cancelamento</h1>
                        <p className="text-muted-foreground">Gerencie as regras de identificação de cancelamento</p>
                    </div>
                    <Button onClick={() => navigate("/configs/cancelamento/new")}>
                        <Plus className="mr-2 h-4 w-4" />
                        Nova Configuração
                    </Button>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Configurações Cadastradas</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            {loading ? (
                                <div className="text-sm text-muted-foreground">Carregando...</div>
                            ) : configs.length === 0 ? (
                                <div className="text-sm text-muted-foreground">Nenhuma configuração cadastrada.</div>
                            ) : (
                                configs.map((config) => (
                                    <ConfigRow
                                        key={config.id}
                                        config={config}
                                        baseLabel={config.base_id ? basesMap[Number(config.base_id)] : undefined}
                                        columnsByBase={columnsByBase}
                                        onToggleActive={(c) => toggleMutation.mutate(c)}
                                        onEdit={handleEdit}
                                        onRequestDelete={requestDelete}
                                    />
                                ))
                            )}
                        </div>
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
                    description="Deseja realmente deletar esta configuração? Esta ação não pode ser desfeita."
                />
            </div>
        </PageSkeletonWrapper>
    );
};

export default ConfigCancelamento;
