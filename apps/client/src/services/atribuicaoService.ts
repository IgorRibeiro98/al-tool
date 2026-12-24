import api from '@/services/api';

export type BaseDaAtribuicao = {
    id: number;
    nome: string;
    tipo: BaseType;
    periodo: string | null;
    periodoChave: string | null;
    /** As da rodada ou, antes dela, as de hoje. */
    linhas: number | null;
    excluida: boolean;
    /** Lida de novo depois da rodada. Nulo se não se sabe qual veio antes. */
    relida: boolean | null;
};

export type AtribuicaoRun = {
    id: number;
    nome?: string | null;
    base_origem_id: number;
    base_destino_id: number;
    mode_write: 'OVERWRITE' | 'ONLY_EMPTY';
    selected_columns: string[];
    update_original_base?: boolean;  // default true
    // CREATED: criada, aguardando o usuário iniciar; PENDING: na fila de execução.
    status: 'CREATED' | 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
    pipeline_stage?: string | null;
    pipeline_progress?: number | null;
    pipeline_stage_label?: string | null;
    erro?: string | null;
    /** Como o banco de dados o disse, em inglês, se foi assim que uma versão anterior o gravou. */
    erro_original?: string | null;
    result_table_name?: string | null;
    created_at?: string;
    updated_at?: string;
    /** Nula se ela foi excluída e não se sabe mais qual era. */
    base_origem?: BaseDaAtribuicao | null;
    base_destino?: BaseDaAtribuicao | null;
    /** As copiadas, na ordem escolhida, com o título na planilha de origem. */
    colunas: Array<{ nome: string; titulo: string }>;
    /** Das copiadas, os nomes das que a base de destino não tinha e ganhou. Nulo se não rodou, ou se não se sabe. */
    colunas_criadas?: string[] | null;
    /** As do destino que acharam par, e quantas ele tinha. Nulas enquanto não rodou, ou se não se sabe. */
    linhas: number | null;
    total_destino: number | null;
    /** Quantos. Só na lista. */
    avisos?: number;
    export_status?: string | null;
    /** Só ao consultar uma. */
    export_erro?: string | null;
    keys?: Array<{
        id: number;
        keys_pair_id: number;
        key_identifier: string;
        ordem: number;
        /** O que tinha quando rodou ou, antes disso, o de hoje. Nulo se a chave foi excluída e ele não ficou guardado. */
        nome: string | null;
    }>;
};

/** `porSituacao`: quantas há em cada `status`, sem contar o filtro. */
export type PaginaDeAtribuicoes = PaginatedResult<AtribuicaoRun> & { porSituacao: Partial<Record<AtribuicaoRun['status'], number>> };

/** Uma página do resultado. Sem `colunas`, a tabela dele não existe mais. */
export type ResultadoDaAtribuicao = PaginatedResult<Record<string, string | number | null>> & {
    columns: string[];
    /** Na ordem em que se mostram. `linha`: a do destino, a da origem e a chave que casou. */
    colunas: Array<{ nome: string; titulo: string; tipo: 'copiada' | 'chave' | 'linha' }>;
    /** Das copiadas, as que são dinheiro. */
    monetarias: string[];
    /** Das copiadas com algum: o número de cada linha, lido como ao conciliar. */
    numeros: Record<string, Array<number | null>>;
};

/** Já iniciada e ainda não terminou (na fila ou executando). */
export const isRunActive = (status?: string) => status === 'PENDING' || status === 'RUNNING';

export function listRuns(page = 1, pageSize = 20, status?: string) {
    const params: { page: number; pageSize: number; status?: string } = { page, pageSize };
    if (status) params.status = status;
    return api.get<PaginaDeAtribuicoes>('/atribuicoes/runs', { params });
}

export type ColunasDaChave = { contabil: string[]; fiscal: string[] };

/** Por que a cópia não foi criada, quando a tela está atrasada (409). `colunas` nulas: a chave foi excluída. */
export type RecusaDaCopia =
    | { codigo: 'CHAVES_MUDARAM'; chaves: Array<{ id: number; nome: string | null; colunas: ColunasDaChave | null }> }
    | { codigo: 'COLUNAS_SUMIRAM'; base: number; colunas: string[] };

export function createRun(data: {
    nome?: string;
    baseOrigemId: number;
    baseDestinoId: number;
    modeWrite: 'OVERWRITE' | 'ONLY_EMPTY';
    selectedColumns: string[];
    updateOriginalBase?: boolean;
    /** `colunas`: as que a tela mostrou. Se a chave não é mais assim, a cópia é recusada; se é, roda com elas. */
    keysPairs: Array<{ keysPairId: number; keyIdentifier?: string; ordem?: number; colunas?: ColunasDaChave }>;
    /** Repetir o pedido com o mesmo devolve a que ele já criou. */
    identificador?: string;
}) {
    return api.post<AtribuicaoRun>('/atribuicoes/runs', data);
}

export function getRun(id: number) {
    return api.get<AtribuicaoRun>(`/atribuicoes/runs/${id}`);
}

export function startRun(id: number) {
    return api.post(`/atribuicoes/runs/${id}/start`);
}

export function getResults(id: number, page = 1, pageSize = 50, search?: string) {
    const params: { page: number; pageSize: number; search?: string } = { page, pageSize };
    if (search) params.search = search;
    return api.get<ResultadoDaAtribuicao>(`/atribuicoes/runs/${id}/results`, { params });
}


// Novo fluxo: checar status e baixar arquivo
export function getExportStatus(id: number) {
    return api.get<{ status: 'ready' | 'processing' }>(`/atribuicoes/runs/${id}/export`);
}

export function getDownloadUrl(id: number) {
    return `${api.defaults.baseURL || ''}/atribuicoes/runs/${id}/download-xlsx`;
}

export function downloadExportFile(id: number) {
    return api.get(`/atribuicoes/runs/${id}/download-xlsx`, { responseType: 'blob' });
}

export function deleteRun(id: number) {
    return api.delete<{ failedFiles?: number }>(`/atribuicoes/runs/${id}`);
}

export default {
    listRuns,
    createRun,
    getRun,
    startRun,
    getResults,
    getExportStatus,
    getDownloadUrl,
    downloadExportFile,
    deleteRun,
};
