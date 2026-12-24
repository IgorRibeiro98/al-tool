import {
    falhaDaLeitura,
    lendo,
    linhasDaBase,
    nomeDaBase,
    periodoDaBase,
    porNome,
    quantasLinhas,
    RELEITURA_FALHOU,
    releituraFalhou,
    TIPO_DO_LADO,
    type Lado,
} from "@/lib/bases";
import { contem } from "@/lib/texto";

/** Se a última leitura falhou, mas há uma anterior, a base continua valendo com os dados dela. */
export const podeUsar = (b: Base) => lendo(b) || !!b.tabela_sqlite;

/** "12/2025, 283 linhas" */
export function detalheDaBase(b: Base): string {
    const periodo = periodoDaBase(b) ?? "Sem período";
    if (lendo(b)) return `${periodo}. Lendo o arquivo`;
    const linhas = linhasDaBase(b);
    const detalhe = linhas == null ? periodo : `${periodo}, ${quantasLinhas(linhas)}`;
    return releituraFalhou(b) ? `${detalhe}. ${RELEITURA_FALHOU}` : detalhe;
}

/** Por que ela não pode ser marcada. */
export function impedimento(b: Base): string | null {
    if (podeUsar(b)) return null;
    if (b.ingest_status !== "FAILED") return "O arquivo ainda não foi lido. Abra Bases para ler.";
    return falhaDaLeitura(b);
}

type NaOrdem = Pick<Base, "id" | "nome" | "periodo" | "periodoChave">;
const grupo = (b: NaOrdem) => (b.periodoChave ? 0 : b.periodo?.trim() ? 1 : 2);

/** Do período mais novo ao mais antigo; depois os que não são mês e ano; por fim, as sem período. */
export function basesDoLado(bases: Base[], lado: Lado): Base[] {
    return bases
        .filter((b) => b.tipo === TIPO_DO_LADO[lado])
        .sort((x, y) => grupo(x) - grupo(y) || (y.periodoChave ?? "").localeCompare(x.periodoChave ?? "") || porNome(x, y) || y.id - x.id);
}

/**
 * Da mais antiga à mais nova, e não na ordem dos cliques: a primeira do pedido dá os títulos das colunas, e as notas
 * do resultado saem nesta ordem.
 */
export const emOrdemDeEnvio = <T extends NaOrdem>(bases: T[]): T[] =>
    [...bases].sort((x, y) => grupo(x) - grupo(y) || (x.periodoChave ?? "").localeCompare(y.periodoChave ?? "") || porNome(x, y) || x.id - y.id);

/** O texto está no nome ou no período, sem ligar para acento nem maiúscula. */
export const achada = (b: Base, texto: string) => contem(`${nomeDaBase(b)} ${b.periodo ?? ""} ${detalheDaBase(b)}`, texto);
