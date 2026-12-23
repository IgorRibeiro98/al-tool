import type { FC } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import ConciliacaoConfigForm, { type ConciliacaoConfigPayload } from '@/components/configs/ConciliacaoConfigForm';
import { createConfigConciliacao } from '@/services/configsService';
import type { KeyRow } from '@/types/configs';

type ApiRequestError = { response?: { data?: { error?: string } }; message?: string };

const DEFAULT_CHAVES: KeyRow[] = [
    { id: 'KEY_1', key_identifier: 'CHAVE_1', mode: 'pair', keys_pair_id: null, contabil_key_id: null, fiscal_key_id: null, ordem: 1 },
];

const NewConfigConciliacao: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const createMutation = useMutation({
        mutationFn: (payload: ConciliacaoConfigPayload) => createConfigConciliacao(payload),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsConciliacao'] });
            toast.success('Configuração de conciliação criada com sucesso!');
            navigate('/configs/conciliacao');
        },
        onError: (err) => {
            console.error('create conciliacao failed', err);
            toast.error((err as ApiRequestError)?.response?.data?.error || 'Falha ao criar configuração');
        },
    });

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => navigate('/configs/conciliacao')}>
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div>
                    <h1 className="text-3xl font-bold">Nova Configuração de Conciliação</h1>
                    <p className="text-muted-foreground">Defina as regras para conciliação entre bases</p>
                </div>
            </div>

            <ConciliacaoConfigForm
                defaultValues={{
                    nome: '',
                    baseContabilId: '',
                    baseFiscalId: '',
                    colunaConciliacaoContabil: '',
                    colunaConciliacaoFiscal: '',
                    inverterSinal: false,
                    diferencaImaterial: null,
                }}
                defaultChaves={DEFAULT_CHAVES}
                submitLabel="Criar Configuração"
                saving={createMutation.isPending}
                onSubmit={(payload) => createMutation.mutate(payload)}
                onCancel={() => navigate('/configs/conciliacao')}
            />
        </div>
    );
};

export default NewConfigConciliacao;
