const POLL_STATUSES = new Set<JobStatus>(['PENDING', 'RUNNING']);

const ETAPAS_DA_RODADA: Readonly<Record<string, string>> = {
    aplicando_estorno: 'Marcando estornos',
    aplicando_cancelamento: 'Separando notas canceladas',
    conciliando: 'Comparando as duas bases',
};

export const NA_FILA = 'Na fila, começa quando a anterior terminar';

/** O que a rodada está fazendo. Sem percentual: o motor não sabe quanto falta. */
export function etapaDaRodada(job: JobConciliacao): string {
    if (job.status === 'PENDING') return NA_FILA;
    return ETAPAS_DA_RODADA[job.pipeline_stage ?? ''] ?? 'Preparando as bases';
}

/** Por que ela não rodou. Pode ter várias linhas, uma para cada coluna que falta. */
export const erroDaRodada = (job: JobConciliacao) => job.erro || 'A rodada parou sem dizer o motivo.';

export function shouldPollJob(job?: JobConciliacao | null): boolean {
    if (!job) return false;
    return POLL_STATUSES.has(job.status);
}

const EXPORT_STATUS_MESSAGES: Readonly<Record<string, string>> = {
    PENDING: 'Exportação na fila',
    IN_PROGRESS: 'Exportação em andamento',
    STARTING: 'Preparando exportação',
    EXPORT_BUILDING_A: 'Montando a base contábil',
    EXPORT_BUILT_A: 'Base contábil montada',
    EXPORT_BUILDING_B: 'Montando a base fiscal',
    EXPORT_BUILT_B: 'Base fiscal montada',
    EXPORT_BUILDING_COMBINED: 'Montando o Comparativo',
    EXPORT_BUILT_COMBINED: 'Comparativo montado',
    EXPORT_ZIPPED: 'Compactando as planilhas',
    EXPORT_DONE: 'Exportação finalizada',
    READY: 'Exportação finalizada',
    FAILED: 'Exportação falhou',
};

// EXPORT_DONE ainda não: ele vem antes de o arquivo ser gravado na conciliação.
const EXPORT_DONE_STATUSES = new Set(['READY', 'DONE']);

function normalizeExportStatus(code?: string | null): string {
    return String(code ?? '').trim().toUpperCase();
}

export function getExportStatusLabel(code?: string | null): string {
    const normalized = normalizeExportStatus(code);
    if (!normalized) return 'Exportação em preparação';
    return EXPORT_STATUS_MESSAGES[normalized] ?? code ?? '';
}

export function isExportStatusDone(code?: string | null): boolean {
    return EXPORT_DONE_STATUSES.has(normalizeExportStatus(code));
}

export function isExportStatusFailed(code?: string | null): boolean {
    return normalizeExportStatus(code) === 'FAILED';
}

export function isExportStatusActive(code?: string | null): boolean {
    const normalized = normalizeExportStatus(code);
    return normalized !== '' && !EXPORT_DONE_STATUSES.has(normalized) && normalized !== 'FAILED';
}
