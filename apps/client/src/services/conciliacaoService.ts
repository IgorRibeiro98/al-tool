import api from '@/services/api';

/** Da mais nova para a mais antiga. */
export function fetchConciliacoes(params: { page: number; pageSize: number; status?: JobStatus }) {
    return api.get<PaginatedResult<JobConciliacao>>('/conciliacoes', { params });
}

/** Os períodos que ainda não foram conciliados, do mais novo ao mais antigo. */
export function fetchPendencias() {
    return api.get<{ data: Pendencia[] }>('/conciliacoes/pendencias');
}

/** Coluna que uma ou mais regras usam e a base não tem. */
export type FaltaDeColuna = {
    lado: 'a' | 'b';
    coluna: string;
    /** Para ler: "Razão, 11/2025". Quem diz qual é a base é o `baseId`. */
    base: string;
    baseId: number;
    /** Primeiro a de conciliação, depois a do lado. */
    regras: EtapaConciliacao[];
    mensagem: string;
};

export type PedidoDeConciliacao = {
    nome?: string;
    etapas: EtapaConciliacao[];
    configConciliacaoId?: number | null;
    configEstornoId?: number | null;
    configCancelamentoId?: number | null;
    configMapeamentoId?: number | null;
    // Vazio, com o lado em uso: a API usa a base da regra, que pode ser de outro mês.
    basesContabeis?: number[];
    basesFiscais?: number[];
    /** As regras e as bases que vão ser usadas, como a tela as mostrou. Se mudaram, a conciliação é recusada. */
    mostrado?: {
        regras: Partial<Record<EtapaConciliacao | 'mapeamento', unknown>>;
        bases: Array<Pick<Base, 'id' | 'nome' | 'periodo' | 'leituras'>>;
    };
    /** Repetir o pedido com o mesmo devolve a que ele já criou. */
    identificador?: string;
};

/** Recusada por coluna que falta, a resposta traz `faltas`; pelo que mudou desde o `mostrado`, `codigo: "TELA_ATRASADA"`. */
export function createConciliacao(data: PedidoDeConciliacao) {
    return api.post('/conciliacoes', data);
}

export function getConciliacao(id: number) {
    return api.get(`/conciliacoes/${id}`);
}

export type ExportSheet = 'base_a' | 'base_b' | 'comparativo';

export function exportConciliacao(id: number, sheets?: ExportSheet[]) {
    return api.post(`/conciliacoes/${id}/exportar`, sheets && sheets.length ? { sheets } : {});
}

/** A última exportação. `arquivo_exportado` pode ser de uma anterior, que continua valendo se esta falhar. */
export type StatusDaExportacao = {
    id: number;
    export_status: string | null;
    export_progress: number | null;
    arquivo_exportado: string | null;
    /** O motivo, quando ela falhou. */
    erro: string | null;
};

export function fetchExportStatus(id: number) {
    return api.get<StatusDaExportacao>(`/conciliacoes/${id}/export-status`);
}

export function downloadConciliacaoFile(id: number) {
    return api.get(`/conciliacoes/${id}/download`, { responseType: 'blob' });
}

export function deleteConciliacao(id: number) {
    return api.delete(`/conciliacoes/${id}`);
}
