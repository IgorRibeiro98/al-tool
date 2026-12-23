import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useCallback, useMemo, useState } from "react";
import type { FC } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import PageSkeletonWrapper from "@/components/PageSkeletonWrapper";
import ConfirmDeleteDialog from "@/components/ConfirmDeleteDialog";
import {
    fetchConfigsConciliacao,
    deleteConfigConciliacao,
} from "@/services/configsService";
import { useBasesQuery } from "@/hooks/useBases";
import { buildBasesMap } from "@/lib/columns";
import { toast } from "sonner";

const SCOPE = "ConfigConciliacao";
const MSG_LOAD_FAILED = "Falha ao carregar configurações";
const MSG_REMOVED = "Configuração removida";

type ConciliacaoConfigItem = {
    id: number;
    nome?: string | null;
    base_contabil_id?: number | null;
    base_fiscal_id?: number | null;
    inverter_sinal_fiscal?: boolean;
    limite_diferenca_imaterial?: string | number | null;
    chaves_contabil?: Record<string, unknown> | string[] | null;
    chaves_fiscal?: Record<string, unknown> | string[] | null;
};

const renderKeyBadges = (keys?: Record<string, unknown> | string[] | null) => {
    if (!keys) return null;
    if (Array.isArray(keys)) {
        return keys.map((k) => (
            <Badge key={String(k)} variant="outline" className="font-mono text-xs">
                {String(k)}
            </Badge>
        ));
    }
    return Object.keys(keys).map((k) => (
        <Badge key={k} variant="outline" className="font-mono text-xs">
            {k}
        </Badge>
    ));
};

const ConfigCard: FC<{
    config: ConciliacaoConfigItem;
    baseLabelMap: Record<number, string>;
    onEdit: (id: number) => void;
    onRequestDelete: (id: number) => void;
}> = ({ config, baseLabelMap, onEdit, onRequestDelete }) => {
    const contabilLabel = config.base_contabil_id ? baseLabelMap[Number(config.base_contabil_id)] : String(config.base_contabil_id ?? "-");
    const fiscalLabel = config.base_fiscal_id ? baseLabelMap[Number(config.base_fiscal_id)] : String(config.base_fiscal_id ?? "-");

    return (
        <div className="p-4 rounded-lg border hover:bg-muted/50 transition-colors">
            <div className="flex items-start justify-between mb-3">
                <div>
                    <p className="font-medium text-lg">{config.nome}</p>
                    <div className="flex gap-2 mt-2">
                        {!!config.inverter_sinal_fiscal && <Badge variant="secondary">Inverter Sinal</Badge>}
                        <Badge variant="outline">Dif. Imaterial: {config.limite_diferenca_imaterial ?? "-"}</Badge>
                    </div>
                </div>
                <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={() => onEdit(config.id)}>
                        <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => onRequestDelete(config.id)}>
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4 text-sm">
                <div>
                    <p className="text-muted-foreground mb-1">Base Contábil</p>
                    <p className="font-medium">{contabilLabel}</p>
                    <p className="text-muted-foreground mt-2 mb-1">Chaves Contábeis</p>
                    <div className="flex gap-1 flex-wrap">{renderKeyBadges(config.chaves_contabil)}</div>
                </div>

                <div>
                    <p className="text-muted-foreground mb-1">Base Fiscal</p>
                    <p className="font-medium">{fiscalLabel}</p>
                    <p className="text-muted-foreground mt-2 mb-1">Chaves Fiscais</p>
                    <div className="flex gap-1 flex-wrap">{renderKeyBadges(config.chaves_fiscal)}</div>
                </div>
            </div>
        </div>
    );
};

const ConfigConciliacao: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const configsQuery = useQuery<ConciliacaoConfigItem[]>({
        queryKey: ['configsConciliacao'],
        queryFn: async () => {
            const res = await fetchConfigsConciliacao();
            return res.data ?? [];
        },
    });
    const configs = useMemo(() => configsQuery.data ?? [], [configsQuery.data]);

    const basesQuery = useBasesQuery();
    const basesMap = useMemo(() => buildBasesMap(basesQuery.data ?? []), [basesQuery.data]);

    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);

    const deleteMutation = useMutation({
        mutationFn: (id: number) => deleteConfigConciliacao(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsConciliacao'] });
            toast.success(MSG_REMOVED);
        },
        onError: (err) => {
            console.error(`${SCOPE} - delete failed`, err);
            toast.error('Falha ao remover configuração');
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

    const handleEdit = useCallback((id: number) => navigate(`/configs/conciliacao/${id}`), [navigate]);

    return (
        <PageSkeletonWrapper loading={configsQuery.isLoading || basesQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="text-3xl font-bold">Configuração de Conciliação</h1>
                        <p className="text-muted-foreground">Gerencie as configurações de conciliação</p>
                    </div>
                    <Button onClick={() => navigate("/configs/conciliacao/new")}>
                        <Plus className="mr-2 h-4 w-4" />
                        Nova Configuração
                    </Button>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Configurações Cadastradas</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-4">
                            {configsQuery.isError ? (
                                <div className="text-sm text-muted-foreground">{MSG_LOAD_FAILED}</div>
                            ) : configs.length === 0 ? (
                                <div className="text-sm text-muted-foreground">Nenhuma configuração cadastrada.</div>
                            ) : (
                                configs.map((config) => (
                                    <ConfigCard
                                        key={config.id}
                                        config={config}
                                        baseLabelMap={basesMap}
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

export default ConfigConciliacao;
