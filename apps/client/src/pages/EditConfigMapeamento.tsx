import { useEffect } from 'react';
import type { FC } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import MapeamentoForm, { type MapeamentoPayload } from '@/components/configs/MapeamentoForm';
import { getConfigMapeamento, updateConfigMapeamento } from '@/services/configsService';

const MSG_INVALID_CONFIG = 'Configuração inválida';
const MSG_LOAD_FAIL = 'Falha ao carregar configuração';
const MSG_SAVE_SUCCESS = 'Configuração atualizada';
const MSG_SAVE_FAIL = 'Falha ao atualizar configuração';

const EditConfigMapeamento: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { id } = useParams();
    const numericId = id ? Number(id) : NaN;
    const validId = Number.isFinite(numericId) && numericId > 0;

    const configQuery = useQuery<ConfigMapeamento>({
        queryKey: ['configsMapeamento', numericId],
        queryFn: async () => {
            const res = await getConfigMapeamento(numericId);
            return res.data as ConfigMapeamento;
        },
        enabled: validId,
    });
    const config = configQuery.data;

    useEffect(() => {
        if (!validId) {
            toast.error(MSG_INVALID_CONFIG);
            navigate('/configs/mapeamento');
        }
    }, [validId, navigate]);

    useEffect(() => {
        if (!configQuery.isError) return;
        console.error('failed to load mapping config', configQuery.error);
        toast.error(MSG_LOAD_FAIL);
        navigate('/configs/mapeamento');
    }, [configQuery.isError, configQuery.error, navigate]);

    const updateMutation = useMutation({
        mutationFn: (payload: MapeamentoPayload) => updateConfigMapeamento(numericId, payload),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsMapeamento'] });
            toast.success(MSG_SAVE_SUCCESS);
            navigate('/configs/mapeamento');
        },
        onError: (err) => {
            console.error('update mapping config failed', err);
            toast.error((err as { response?: { data?: { error?: string } } })?.response?.data?.error || MSG_SAVE_FAIL);
        },
    });

    return (
        <PageSkeletonWrapper loading={configQuery.isLoading}>
            <div className="space-y-6">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" onClick={() => navigate('/configs/mapeamento')}>
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold">Editar Configuração de Mapeamento</h1>
                        <p className="text-muted-foreground">Atualize o relacionamento entre colunas</p>
                    </div>
                </div>

                {config && (
                    <MapeamentoForm
                        key={numericId}
                        defaultValues={{
                            nome: config.nome ?? '',
                            baseContabilId: config.base_contabil_id,
                            baseFiscalId: config.base_fiscal_id,
                        }}
                        initialConfig={config}
                        namePlaceholder="Nome do mapeamento"
                        submitLabel="Salvar Alterações"
                        saving={updateMutation.isPending}
                        onSubmit={(payload) => updateMutation.mutate(payload)}
                        onCancel={() => navigate('/configs/mapeamento')}
                    />
                )}
            </div>
        </PageSkeletonWrapper>
    );
};

export default EditConfigMapeamento;
