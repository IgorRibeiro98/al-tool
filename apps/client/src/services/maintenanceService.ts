import api from './api';

export function maintenanceCleanup() {
    return api.post('/maintenance/cleanup');
}

export function maintenanceCleanupStorage() {
    return api.post('/maintenance/cleanup/storage');
}
