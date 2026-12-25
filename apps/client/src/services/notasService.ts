import type { Contagem, Situacao } from "@/lib/situacao";
import api from "./api";

export type Coluna = { nome: string; titulo: string; monetaria: boolean; padrao: boolean };

/** Uma linha do resultado, com os dois lados. `a` e `b` trazem as colunas pedidas; nulo é o lado que não existe. */
export type Nota = {
    id: string;
    situacao: Situacao | null;
    grupo: string | null;
    chave: string | null;
    chaveValor: string | null;
    /** Soma das linhas do lado. Também é nulo quando o valor é ilegível: quem diz se o lado existe é `linhasA`. */
    valorA: number | null;
    valorB: number | null;
    diferenca: number | null;
    linhasA: number;
    linhasB: number;
    a: Record<string, unknown> | null;
    b: Record<string, unknown> | null;
};

export type PaginaDeNotas = PaginatedResult<Nota> & {
    /** Respeita a busca e ignora o filtro. `grupo` só vem em rodada que não comparou as bases. */
    resumo: { situacao: Contagem; grupo: { a: Record<string, number>; b: Record<string, number> } };
    /** De todas as notas do filtro, e não só da página. */
    somas: { a: number; b: number; diferenca: number };
    colunas: { a: Coluna[]; b: Coluna[] };
    searchColumns: Array<{ id: string; label: string }>;
    sinalInvertido: boolean;
};

export type FiltroNotas = {
    page: number;
    situacao?: Situacao;
    /** Vazio é a linha sem marca. */
    grupo?: string;
    lado?: "a" | "b";
    search?: string;
    searchColumn?: string;
    ordem?: "arquivo" | "diferenca";
    colunasA?: string[];
    colunasB?: string[];
};

export type CampoDaNota = {
    tituloA: string | null;
    tituloB: string | null;
    a: unknown;
    b: unknown;
    /** Nulo quando não se compara. */
    igual: boolean | null;
    /** A linha do valor. */
    valor: boolean;
};
export type LinhaDaNota = {
    rowId: number;
    base: string | null;
    periodo: string | null;
    /** Com o sinal da comparação; ilegível vem como texto. */
    valor: number | string | null;
    valores: Record<string, unknown>;
};
export type NotaDetalhe = Pick<Nota, "id" | "situacao" | "grupo" | "chave" | "valorA" | "valorB" | "diferenca"> & {
    nomeDaChave: string | null;
    /** Quantas linhas o lado tem; `linhasA` e `linhasB` param em 50. */
    totalA: number;
    totalB: number;
    campos: CampoDaNota[];
    linhasA: LinhaDaNota[];
    linhasB: LinhaDaNota[];
};

// O FastAPI lê listas como parâmetro repetido: colunasA=x&colunasA=y.
const paramsSerializer = { indexes: null };

export async function fetchNotas(id: number, filtro: FiltroNotas): Promise<PaginaDeNotas> {
    const { data } = await api.get(`/conciliacoes/${id}/notas`, { params: filtro, paramsSerializer });
    return data;
}

export async function fetchNota(
    id: number,
    notaId: string,
    colunas: { colunasA?: string[]; colunasB?: string[] },
): Promise<NotaDetalhe> {
    const { data } = await api.get(`/conciliacoes/${id}/notas/${notaId}`, { params: colunas, paramsSerializer });
    return data;
}
