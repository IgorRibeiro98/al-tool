import api from '@/services/api';

export function fetchBases(params?: Record<string, unknown>) {
    return api.get('/bases', { params });
}

export function fetchBasePreview(id: number) {
    return api.get(`/bases/${id}/preview`);
}

export function getBase(id: number) {
    return api.get(`/bases/${id}`);
}

export function getBaseColumns(id: number) {
    return api.get(`/bases/${id}/columns`);
}

/**
 * `automatica`: ninguém pediu, e o servidor só lê a que nunca foi lida. `reler`: a pessoa confirmou que perde
 * o que foi criado na base. Sem ele, a que já tem dados não é lida: a resposta é o estado dela.
 */
export function ingestBase(id: number, body: { automatica?: true; reler?: true } = {}) {
    return api.post(`/bases/${id}/ingest`, body);
}

export function deleteBase(id: number) {
    return api.delete(`/bases/${id}`);
}

export function createDerivedColumn(id: number, sourceColumn: string, op: string) {
    return api.post(`/bases/${id}/columns/derived`, { sourceColumn, op });
}

/** Coluna de valor da base e as que o app sugere (sqlite_name), as mais prováveis primeiro. */
export function getColunaValor(baseId: number) {
    return api.get<{ coluna: string | null; sugestoes: string[] }>(`/bases/${baseId}/coluna-valor`);
}

/** Define a coluna de valor; o backend cria ABS e Inverter a partir dela. */
export function setColunaValor(baseId: number, coluna: string) {
    return api.put(`/bases/${baseId}/coluna-valor`, { coluna });
}

export function getDerivedColumnJobs(baseId: number) {
    return api.get(`/bases/${baseId}/columns/derived/jobs`);
}

/** Uma cópia que terminou, bem ou mal, e as mais velhas da mesma coluna. */
export function deleteDerivedColumnJob(baseId: number, jobId: number) {
    return api.delete(`/bases/${baseId}/columns/derived/jobs/${jobId}`);
}

export function setBaseColumnMonetary(baseId: number, columnId: number, isMonetary: boolean | number) {
    return api.patch(`/bases/${baseId}/columns/${columnId}`, { is_monetary: Number(isMonetary) === 1 || isMonetary === true ? 1 : 0 });
}

export function reuseMonetaryFlags(baseId: number, body: { targetBaseIds?: number[]; applyToSameTipo?: boolean; matchBy?: 'excel_name' | 'sqlite_name'; override?: boolean }) {
    return api.post(`/bases/${baseId}/reuse-monetary`, body);
}

/** O nome, o período ou a base de referência. */
export function patchBase(id: number, corpo: Partial<Pick<Base, 'nome' | 'periodo' | 'reference_base_id'>>) {
    return api.patch(`/bases/${id}`, corpo);
}

export function createBases(formData: FormData) {
    // Let the browser/axios set the multipart boundary header
    return api.post('/bases', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
    });
}

export function fetchBaseSubtypes() {
    return api.get('/bases/subtypes');
}

export function getBaseSubtype(id: number) {
    return api.get(`/bases/subtypes/${id}`);
}

export function createBaseSubtype(body: { name: string }) {
    return api.post('/bases/subtypes', body);
}

export function updateBaseSubtype(id: number, body: { name?: string }) {
    return api.put(`/bases/subtypes/${id}`, body);
}

export function deleteBaseSubtype(id: number) {
    return api.delete(`/bases/subtypes/${id}`);
}

export default {
    fetchBases,
    ingestBase,
    createBases,
    fetchBasePreview,
    getBase,
    getBaseColumns,
    createDerivedColumn,
    getColunaValor,
    setColunaValor,
    getDerivedColumnJobs,
    deleteDerivedColumnJob,
    setBaseColumnMonetary,
    reuseMonetaryFlags,
    patchBase,
    fetchBaseSubtypes,
    createBaseSubtype,
    updateBaseSubtype,
    deleteBaseSubtype
};