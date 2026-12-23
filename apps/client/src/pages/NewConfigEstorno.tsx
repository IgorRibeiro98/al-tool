import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import type { FC } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createConfigEstorno } from "@/services/configsService";
import EstornoForm, { type EstornoFormValues } from "@/components/configs/EstornoForm";

const LIST_ROUTE = "/configs/estorno";
const MSG_CREATE_SUCCESS = "Configuração de estorno criada com sucesso!";
const MSG_CREATE_FAIL = "Falha ao criar configuração";

const extractApiError = (err: unknown) =>
    (err as { response?: { data?: { error?: string } } })?.response?.data?.error;

const NewConfigEstorno: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const createMutation = useMutation({
        mutationFn: (values: EstornoFormValues) =>
            createConfigEstorno({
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
            toast.success(MSG_CREATE_SUCCESS);
            navigate(LIST_ROUTE);
        },
        onError: (err) => {
            console.error("createConfigEstorno failed", err);
            toast.error(extractApiError(err) || MSG_CREATE_FAIL);
        },
    });

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => navigate(LIST_ROUTE)}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div>
                    <h1 className="text-3xl font-bold">Nova Configuração de Estorno</h1>
                    <p className="text-muted-foreground">Defina as regras para identificação de estorno</p>
                </div>
            </div>

            <EstornoForm
                mode="create"
                onSubmit={(values) => createMutation.mutate(values)}
                submitting={createMutation.isPending}
                onCancel={() => navigate(LIST_ROUTE)}
            />
        </div>
    );
};

export default NewConfigEstorno;
