declare global {
    type BaseType = 'CONTABIL' | 'FISCAL';

    interface Base {
        id: number;
        tipo: BaseType;
        nome?: string | null;
        periodo?: string | null;
        // "2025-12"; nulo se o período não é mês e ano
        periodoChave?: string | null;
        arquivo_caminho?: string | null;
        tabela_sqlite?: string | null;
        created_at?: string | null;
        updated_at?: string | null;
        conversion_status?: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'RUNNING' | null;
        header_linha_inicial?: number | null;
        header_coluna_inicial?: number | null;
        conversion_started_at?: string | null;
        conversion_finished_at?: string | null;
        conversion_error?: string | null;
        subtype?: string | null;
        reference_base_id?: number | null;
        coluna_valor?: string | null;
        // linhas da última leitura (na lista, sem consultar o banco de dados); nulo: não contadas
        rowCount?: number | null;
        // o aviso mais grave, sem os informativos (só na lista)
        aviso?: { severidade: 'erro' | 'alerta'; mensagem: string } | null;
        // cresce quando as colunas ou a tabela mudam
        versao?: number;
        // há conciliação ou atribuição em curso, que pode criar colunas nela
        pode_mudar?: boolean;
        // ingest job info (added to support background ingestion status)
        ingest_in_progress?: boolean;
        ingest_status?: JobStatus | null;
        ingest_job?: {
            id: number;
            base_id: number;
            status: JobStatus;
            erro?: string | null;
            created_at?: string | null;
            updated_at?: string | null;
        } | null;
    }

    interface BaseColumn {
        id?: number;
        base_id?: number;
        col_index: number; // a ordem na base, da zero; a primeira coluna lida pode não ser a A
        letra?: string | null; // a da coluna na planilha; nula na que o app criou
        excel_name?: string | null;
        sqlite_name: string;
        is_monetary?: number | boolean | null;
        derivada?: 'ABS' | 'INVERTER' | null; // criada pelo app a partir da coluna de valor
        created_at?: string | null;
    }

    // UI-friendly column shape used across the frontend
    interface Column {
        excel?: string | null;
        sqlite?: string | null;
        index?: string | null;
    }

    // Central key definitions and pairs
    type KeyRow = { id: string; key_identifier: string; mode: 'pair' | 'separate'; keys_pair_id?: number | null; contabil_key_id?: number | null; fiscal_key_id?: number | null; ordem?: number };

    interface KeyDefinition {
        id: number;
        key_identifier?: string | null;
        nome?: string | null;
        base_tipo?: BaseType | string | null;
        base_subtype?: string | null;
        // stored as JSON array or native array depending on backend
        columns?: string[] | string | null;
        created_at?: string | null;
        updated_at?: string | null;
    }

    interface KeysPair {
        id: number;
        nome?: string | null;
        contabil_key_id?: number | null;
        fiscal_key_id?: number | null;
        created_at?: string | null;
        updated_at?: string | null;
    }

    /** `bases` e `chaves`: quantas têm o nome dele. */
    interface BaseSubtype {
        id: number;
        name: string;
        bases: number;
        chaves: number;
    }

    /** `usos`: quantas conciliações da lista a usam; só vem na lista de regras. */
    interface ConfigCancelamento {
        id: number;
        usos?: number;
        base_id: number;
        nome?: string | null;
        coluna_indicador: string;
        valor_cancelado: string;
        valor_nao_cancelado: string;
        ativa: boolean;
        created_at?: string | null;
        updated_at?: string | null;
    }

    interface ConfigEstorno {
        id: number;
        usos?: number;
        base_id: number;
        nome?: string | null;
        coluna_a: string;
        coluna_b: string;
        coluna_soma: string;
        limite_zero?: number | null;
        ativa: boolean;
        created_at?: string | null;
        updated_at?: string | null;
    }

    /** `usos_sem_copia`: das que a usam, as feitas antes de o app guardar uma cópia da regra; só vem na lista. */
    interface ConfigConciliacao {
        id: number;
        usos?: number;
        usos_sem_copia?: number;
        nome?: string | null;
        base_contabil_id: number | null;
        base_fiscal_id: number | null;
        // por identificador, as colunas que valem hoje
        chaves_contabil: Record<string, string[]> | null;
        chaves_fiscal: Record<string, string[]> | null;
        coluna_conciliacao_contabil: string | null;
        coluna_conciliacao_fiscal: string | null;
        inverter_sinal_fiscal?: boolean;
        limite_diferenca_imaterial?: number | null;
        created_at?: string | null;
        updated_at?: string | null;
    }

    interface ConfigMapeamento {
        id: number;
        usos?: number;
        usos_sem_copia?: number;
        nome?: string | null;
        base_contabil_id: number | null;
        base_fiscal_id: number | null;
        mapeamentos: Array<{ coluna_contabil: string; coluna_fiscal: string }>;
        created_at?: string | null;
        updated_at?: string | null;
    }

    type JobStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';

    type EtapaConciliacao = 'estorno' | 'cancelamento' | 'conciliacao';
    // `linhas`: só na lista; as de hoje, nulo se a base foi excluída ou não foi contada
    // `periodo`: como foi digitado; `periodoChave`: "2025-12", nulo se não é mês e ano
    type BaseDoJob = { id: number; nome: string; periodo?: string | null; periodoChave?: string | null; linhas?: number | null };

    interface JobConciliacao {
        id: number;
        nome?: string | null;
        config_conciliacao_id?: number | null;
        etapas: EtapaConciliacao[];
        // bases de cada lado; antes de rodar, as que ele usaria
        bases?: { a: BaseDoJob[]; b: BaseDoJob[] };
        // só nos detalhes: os ids das que não existem mais; as de quem já rodou continuam em `bases`
        basesExcluidas?: { a: number[]; b: number[] };
        // contagens gravadas quando a rodada termina; nulo antes disso
        resumo?: import('@/hooks/useNotas').NotasContadas | null;
        // quantos avisos, sem os informativos (só na lista)
        avisos?: number;
        config_estorno_id?: number | null;
        config_cancelamento_id?: number | null;
        config_mapeamento_id?: number | null;
        base_contabil_id_override?: number | null;
        base_fiscal_id_override?: number | null;
        status: JobStatus;
        erro?: string | null;
        arquivo_exportado?: string | null;
        export_status?: string | null;
        export_progress?: number | null;
        pipeline_stage?: string | null;
        pipeline_stage_label?: string | null;
        pipeline_progress?: number | null;
        // nome de hoje de cada regra usada (só nos detalhes); nulo com id: a regra foi excluída
        config_conciliacao_nome?: string | null;
        config_estorno_nome?: string | null;
        config_cancelamento_nome?: string | null;
        config_mapeamento_nome?: string | null;
        created_at?: string | null;
        updated_at?: string | null;
    }

    // Período mais novo que o último conciliado, com as bases que já estão no app.
    // Um lado vazio é a base que falta importar.
    interface Pendencia {
        periodo: string; // "2025-12"
        a: Array<{ id: number; nome: string; linhas: number | null }>;
        b: Array<{ id: number; nome: string; linhas: number | null }>;
    }

    interface PaginatedResult<T> {
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
        data: T[];
    }

    interface ExportInfo {
        path: string;
        filename: string;
        tipo?: string | null; // ex: 'zip' ou 'xlsx'
    }

    // Tudo da mesma versão da base.
    interface BasePreview {
        versao: number;
        coluna_valor: string | null;
        linhas: number | null;
        colunas: BaseColumn[];
        // as da tabela, que pode ter outras além das `colunas`
        columns: string[];
        rows: Array<Record<string, string | null>>;
        // só das colunas com algum: o número de cada linha, lido como ao conciliar
        numeros: Record<string, Array<number | null>>;
    }

    // helper types for API error responses
    interface ApiError {
        error: string;
        details?: unknown;
    }

}

export { };