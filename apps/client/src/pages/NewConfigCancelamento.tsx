import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import type { FC } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createConfigCancelamento } from "@/services/configsService";
import CancelamentoForm, { type CancelamentoFormValues } from "@/components/configs/CancelamentoForm";

const MSG_CREATE_SUCCESS = "Configuração de cancelamento criada com sucesso!";
const MSG_CREATE_FAIL = "Falha ao criar configuração";

const extractApiError = (err: unknown) =>
    (err as { response?: { data?: { error?: string } } })?.response?.data?.error;

const NewConfigCancelamento: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const createMutation = useMutation({
        mutationFn: (values: CancelamentoFormValues) =>
            createConfigCancelamento({
                nome: values.nome,
                coluna_indicador: values.coluna,
                valor_cancelado: values.valorCancelado,
                valor_nao_cancelado: values.valorNaoCancelado,
                base_id: Number(values.baseId),
                ativa: !!values.ativa,
            }),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["configsCancelamento"] });
            toast.success(MSG_CREATE_SUCCESS);
            navigate("/configs/cancelamento");
        },
        onError: (err) => {
            console.error("create config cancelamento failed", err);
            toast.error(extractApiError(err) || MSG_CREATE_FAIL);
        },
    });

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => navigate("/configs/cancelamento")}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div>
                    <h1 className="text-3xl font-bold">Nova Configuração de Cancelamento</h1>
                    <p className="text-muted-foreground">Defina as regras para identificação de cancelamento</p>
                </div>
            </div>

            <CancelamentoForm
                mode="create"
                onSubmit={(values) => createMutation.mutate(values)}
                submitting={createMutation.isPending}
                onCancel={() => navigate("/configs/cancelamento")}
            />
        </div>
    );
};

export default NewConfigCancelamento;
