import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import type { FC } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import PageSkeletonWrapper from "@/components/PageSkeletonWrapper";
import ConfirmDeleteDialog from "@/components/ConfirmDeleteDialog";
import { getConfigEstorno, updateConfigEstorno, deleteConfigEstorno } from "@/services/configsService";
import EstornoForm, { type EstornoFormValues } from "@/components/configs/EstornoForm";

const SCOPE = "EditConfigEstorno";
const LIST_ROUTE = "/configs/estorno";
const MSG_LOAD_FAILED = "Falha ao carregar configuração";
const MSG_SAVE_SUCCESS = "Configuração atualizada";
const MSG_SAVE_FAILED = "Falha ao atualizar configuração";
const MSG_DELETE_SUCCESS = "Configuração excluída";
const MSG_DELETE_FAILED = "Falha ao excluir configuração";

const extractApiError = (err: unknown) =>
    (err as { response?: { data?: { error?: string } } })?.response?.data?.error;

const EditConfigEstorno: FC = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const numId = Number(id);
    const hasValidId = !!id && !Number.isNaN(numId);

    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

    const configQuery = useQuery<ConfigEstorno>({
        queryKey: ["configsEstorno", numId],
        queryFn: async () => {
            const res = await getConfigEstorno(numId);
            return res.data;
        },
        enabled: hasValidId,
    });

    useEffect(() => {
        if (configQuery.isError) {
            console.error(`${SCOPE} - failed to load config`, configQuery.error);
            toast.error(MSG_LOAD_FAILED);
        }
    }, [configQuery.isError, configQuery.error]);

    const updateMutation = useMutation({
        mutationFn: (values: EstornoFormValues) =>
            updateConfigEstorno(numId, {
                nome: values.nome,
                coluna_a: values.colunaA,
                coluna_b: values.colunaB,
                coluna_soma: values.colunaSoma,
                limite_zero: values.limiteZero ? 1 : 0,
                base_id: Number(values.baseId),
                ativa: !!values.ativa,
            }),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["configsEstorno"] });
            toast.success(MSG_SAVE_SUCCESS);
            navigate(LIST_ROUTE);
        },
        onError: (err) => {
            console.error(`${SCOPE} - update failed`, err);
            toast.error(extractApiError(err) || MSG_SAVE_FAILED);
        },
    });

    const deleteMutation = useMutation({
        mutationFn: () => deleteConfigEstorno(numId),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["configsEstorno"] });
            toast.success(MSG_DELETE_SUCCESS);
            navigate(LIST_ROUTE);
        },
        onError: (err) => {
            console.error(`${SCOPE} - delete failed`, err);
            toast.error(extractApiError(err) || MSG_DELETE_FAILED);
        },
        onSettled: () => {
            setDeleteDialogOpen(false);
        },
    });

    const cfg = configQuery.data;
    const defaultValues: EstornoFormValues | undefined = cfg
        ? {
            nome: cfg.nome ?? "",
            colunaA: cfg.coluna_a ?? "",
            colunaB: cfg.coluna_b ?? "",
            colunaSoma: cfg.coluna_soma ?? "",
            limiteZero: !!cfg.limite_zero,
            baseId: cfg.base_id ? String(cfg.base_id) : "",
            ativa: !!cfg.ativa,
        }
        : undefined;

    return (
        <PageSkeletonWrapper loading={configQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" onClick={() => navigate(LIST_ROUTE)}>
                        <ArrowLeft className="h-5 w-5" />
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold">Editar Configuração de Estorno</h1>
                        <p className="text-muted-foreground">Altere os parâmetros da configuração</p>
                    </div>
                </div>

                {defaultValues ? (
                    <EstornoForm
                        mode="edit"
                        defaultValues={defaultValues}
                        onSubmit={(values) => updateMutation.mutate(values)}
                        submitting={updateMutation.isPending}
                        onCancel={() => navigate(LIST_ROUTE)}
                        onDelete={() => setDeleteDialogOpen(true)}
                    />
                ) : null}

                <ConfirmDeleteDialog
                    open={deleteDialogOpen}
                    onOpenChange={setDeleteDialogOpen}
                    onConfirm={() => deleteMutation.mutate()}
                    deleting={deleteMutation.isPending}
                    description="Tem certeza que deseja excluir esta configuração? Esta ação não pode ser desfeita."
                />
            </div>
        </PageSkeletonWrapper>
    );
};

export default EditConfigEstorno;
