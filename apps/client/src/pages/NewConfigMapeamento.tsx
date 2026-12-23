import type { FC } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import MapeamentoForm, { type MapeamentoPayload } from '@/components/configs/MapeamentoForm';
import { createConfigMapeamento } from '@/services/configsService';

const NewConfigMapeamento: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const createMutation = useMutation({
        mutationFn: (payload: MapeamentoPayload) => createConfigMapeamento(payload),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsMapeamento'] });
            toast.success('Configuração criada');
            navigate('/configs/mapeamento');
        },
        onError: (err) => {
            console.error('create mapping config failed', err);
            toast.error((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Falha ao criar configuração');
        },
    });

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => navigate('/configs/mapeamento')}>
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div>
                    <h1 className="text-3xl font-bold">Nova Configuração de Mapeamento</h1>
                    <p className="text-muted-foreground">Relacione as colunas contábeis e fiscais</p>
                </div>
            </div>

            <MapeamentoForm
                defaultValues={{ nome: '', baseContabilId: undefined, baseFiscalId: undefined }}
                namePlaceholder="Ex: Mapeamento Padrão"
                submitLabel="Salvar Configuração"
                saving={createMutation.isPending}
                onSubmit={(payload) => createMutation.mutate(payload)}
                onCancel={() => navigate('/configs/mapeamento')}
            />
        </div>
    );
};

export default NewConfigMapeamento;
