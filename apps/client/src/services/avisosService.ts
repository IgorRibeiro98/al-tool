import api from '@/services/api';

export type EscopoAviso = 'base' | 'conciliacao' | 'atribuicao';

export type Aviso = {
    id: number;
    codigo: string;
    severidade: 'erro' | 'alerta' | 'info';
    mensagem: string;
    quantidade: number;
    exemplos: Array<Record<string, unknown>>;
};

const ROTAS: Record<EscopoAviso, string> = {
    base: '/bases',
    conciliacao: '/conciliacoes',
    atribuicao: '/atribuicoes/runs',
};

export async function fetchAvisos(escopo: EscopoAviso, id: number): Promise<Aviso[]> {
    const res = await api.get(`${ROTAS[escopo]}/${id}/avisos`);
    return res.data?.data ?? [];
}
