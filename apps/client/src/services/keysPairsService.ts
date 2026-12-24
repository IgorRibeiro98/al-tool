import api from '@/services/api';

/** Todos: sem dizer quantos, viriam só os 100 primeiros. */
export function fetchKeysPairs() {
    return api.get('/keys-pairs', { params: { pageSize: 1000 } });
}

export function getKeysPair(id: number) {
    return api.get(`/keys-pairs/${id}`);
}

export function createKeysPair(payload: unknown) {
    return api.post('/keys-pairs', payload);
}

export function updateKeysPair(id: number, payload: unknown) {
    return api.put(`/keys-pairs/${id}`, payload);
}

export function deleteKeysPair(id: number) {
    return api.delete(`/keys-pairs/${id}`);
}

export default { fetchKeysPairs, getKeysPair, createKeysPair, updateKeysPair, deleteKeysPair };
