import api from '@/services/api';

/** Da mais nova para a mais antiga. */
export function fetchConciliacoes(params: { page: number; pageSize: number }) {
    return api.get<PaginatedResult<JobConciliacao>>('/conciliacoes', { params });
}

/** Os períodos que ainda não foram conciliados, do mais novo ao mais antigo. */
export function fetchPendencias() {
    return api.get<{ data: Pendencia[] }>('/conciliacoes/pendencias');
}

export function createConciliacao(data: {
    nome?: string;
    etapas: EtapaConciliacao[];
    configConciliacaoId?: number | null;
    configEstornoId?: number | null;
    configCancelamentoId?: number | null;
    configMapeamentoId?: number | null;
    // Vazio: usa a base da configuração.
    basesContabeis?: number[];
    basesFiscais?: number[];
}) {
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

export default { fetchConciliacoes, fetchPendencias, createConciliacao, getConciliacao, exportConciliacao, fetchExportStatus, downloadConciliacaoFile, deleteConciliacao };