import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import PageSkeletonWrapper from '@/components/PageSkeletonWrapper';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import ConciliacaoConfigForm, { type ConciliacaoConfigPayload, type ConciliacaoFormValues } from '@/components/configs/ConciliacaoConfigForm';
import { getConfigConciliacao, updateConfigConciliacao, deleteConfigConciliacao } from '@/services/configsService';
import type { KeyRow } from '@/types/configs';

type ConfigKeyEntry = {
    id?: number | string;
    key_identifier?: string;
    keys_pair_id?: number | null;
    contabil_key_id?: number | null;
    fiscal_key_id?: number | null;
    ordem?: number;
};

type ConciliacaoConfigDto = {
    nome?: string | null;
    base_contabil_id?: number | null;
    base_fiscal_id?: number | null;
    coluna_conciliacao_contabil?: string | null;
    coluna_conciliacao_fiscal?: string | null;
    limite_diferenca_imaterial?: number | null;
    inverter_sinal_fiscal?: boolean | null;
    keys?: ConfigKeyEntry[] | null;
    chaves_contabil?: unknown;
    chaves_fiscal?: unknown;
};

type ApiRequestError = { response?: { data?: { error?: string } }; message?: string };

const parseChaves = (raw: unknown): Record<string, string[]> => {
    try {
        const p = raw || {};
        if (Array.isArray(p)) return { CHAVE_1: p } as Record<string, string[]>;
        if (p && typeof p === 'object') return p as Record<string, string[]>;
        return {};
    } catch { return {}; }
};

/** Normaliza as chaves da config: prefere o contrato novo `keys`, fallback para o legado chaves_contabil/chaves_fiscal. */
const buildChavesFromConfig = (cfg: ConciliacaoConfigDto): KeyRow[] => {
    if (Array.isArray(cfg.keys) && cfg.keys.length > 0) {
        return cfg.keys.map((k, i) => ({
            id: k.id ? String(k.id) : `KEY_${i + 1}`,
            key_identifier: k.key_identifier || `CHAVE_${i + 1}`,
            mode: k.keys_pair_id ? 'pair' : 'separate',
            keys_pair_id: k.keys_pair_id ?? null,
            contabil_key_id: k.contabil_key_id ?? null,
            fiscal_key_id: k.fiscal_key_id ?? null,
            ordem: k.ordem ?? (i + 1),
        }));
    }
    const chCont = parseChaves(cfg.chaves_contabil);
    const chFisc = parseChaves(cfg.chaves_fiscal);
    const keys = Array.from(new Set([...Object.keys(chCont || {}), ...Object.keys(chFisc || {})]));
    const rows: KeyRow[] = keys.map((k, i) => ({ id: k, key_identifier: k, mode: 'separate', keys_pair_id: null, contabil_key_id: null, fiscal_key_id: null, ordem: i + 1 }));
    if (rows.length === 0) rows.push({ id: 'KEY_1', key_identifier: 'CHAVE_1', mode: 'pair', keys_pair_id: null, contabil_key_id: null, fiscal_key_id: null, ordem: 1 });
    return rows;
};

const EditConfigConciliacao: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { id } = useParams<{ id: string }>();
    const numericId = Number(id);
    const validId = Number.isFinite(numericId) && numericId > 0;

    const configQuery = useQuery<ConciliacaoConfigDto>({
        queryKey: ['configsConciliacao', numericId],
        queryFn: async () => {
            const res = await getConfigConciliacao(numericId);
            return res.data?.data || res.data || {};
        },
        enabled: validId,
    });
    const config = configQuery.data;

    const defaultValues = useMemo<ConciliacaoFormValues | null>(() => {
        if (!config) return null;
        return {
            nome: config.nome || '',
            baseContabilId: config.base_contabil_id ? String(config.base_contabil_id) : '',
            baseFiscalId: config.base_fiscal_id ? String(config.base_fiscal_id) : '',
            colunaConciliacaoContabil: config.coluna_conciliacao_contabil ? String(config.coluna_conciliacao_contabil) : '',
            colunaConciliacaoFiscal: config.coluna_conciliacao_fiscal ? String(config.coluna_conciliacao_fiscal) : '',
            diferencaImaterial: config.limite_diferenca_imaterial ?? null,
            inverterSinal: !!config.inverter_sinal_fiscal,
        };
    }, [config]);

    const defaultChaves = useMemo<KeyRow[]>(() => (config ? buildChavesFromConfig(config) : []), [config]);

    const updateMutation = useMutation({
        mutationFn: (payload: ConciliacaoConfigPayload) => updateConfigConciliacao(numericId, payload),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsConciliacao'] });
            toast.success('Configuração atualizada');
            navigate('/configs/conciliacao');
        },
        onError: (err) => {
            console.error('update failed', err);
            toast.error((err as ApiRequestError)?.response?.data?.error || 'Erro ao salvar configuração');
        },
    });

    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const deleteMutation = useMutation({
        mutationFn: () => deleteConfigConciliacao(numericId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['configsConciliacao'] });
            toast.success('Configuração excluída');
            navigate('/configs/conciliacao');
        },
        onError: (err) => {
            console.error('delete failed', err);
            toast.error((err as ApiRequestError)?.response?.data?.error || 'Falha ao excluir configuração');
        },
        onSettled: () => setDeleteDialogOpen(false),
    });

    return (
        <PageSkeletonWrapper loading={configQuery.isLoading}>
            <div className="space-y-6 p-4">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="icon" aria-label="Voltar" onClick={() => navigate('/configs/conciliacao')}>
                        <ArrowLeft className="h-5 w-5" />
                    </Button>
                    <div>
                        <h1 className="text-3xl font-bold">Editar Configuração de Conciliação</h1>
                        <p className="text-muted-foreground">Altere os parâmetros da configuração</p>
                    </div>
                </div>

                {configQuery.isError || !validId ? (
                    <p className="text-sm text-muted-foreground">Falha ao carregar configuração</p>
                ) : defaultValues && (
                    <ConciliacaoConfigForm
                        key={numericId}
                        defaultValues={defaultValues}
                        defaultChaves={defaultChaves}
                        submitLabel="Salvar Alterações"
                        saving={updateMutation.isPending}
                        onSubmit={(payload) => updateMutation.mutate(payload)}
                        onCancel={() => navigate('/configs/conciliacao')}
                        extraActions={(
                            <Button type="button" variant="destructive" onClick={() => setDeleteDialogOpen(true)}>
                                <Trash2 className="mr-2 h-4 w-4" />Excluir
                            </Button>
                        )}
                    />
                )}
            </div>
            <ConfirmDeleteDialog
                open={deleteDialogOpen}
                onOpenChange={setDeleteDialogOpen}
                onConfirm={() => deleteMutation.mutate()}
                deleting={deleteMutation.isPending}
                description="Deseja realmente excluir esta configuração? Esta ação não pode ser desfeita."
            />
        </PageSkeletonWrapper>
    );
};

export default EditConfigConciliacao;
