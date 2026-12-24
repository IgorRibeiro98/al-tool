import { inteiro } from "@/lib/formato";
import { SITUACOES, totalDeNotas, type Contagem, type Situacao } from "@/lib/situacao";
import type { FiltroNotas } from "@/services/notasService";

export type Lado = "a" | "b";
export const LADOS: Lado[] = ["a", "b"];
export const NOMES_DOS_LADOS = { a: "Contábil", b: "Fiscal" } as const;

export type Filtro = {
    /** O que vai no endereço. */
    id: string;
    nome: string;
    /** Nulo quando não se sabe: a busca que daria o número falhou. */
    total: number | null;
    situacao?: Situacao;
    pedido: Pick<FiltroNotas, "situacao" | "grupo" | "lado">;
};

const TODAS = { id: "todas", nome: "Todas" };

export function filtrosDaComparacao(contagem: Contagem | null): Filtro[] {
    return [
        ...SITUACOES.map(({ id, nome }) => ({ id, nome, total: contagem && contagem[id], situacao: id, pedido: { situacao: id } })),
        { ...TODAS, total: contagem && totalDeNotas(contagem), pedido: {} },
    ];
}

type Grupo = {
    grupo: string;
    id: string;
    nome: string;
    /** O nome na linha e, em minúsculas, depois do número 1. */
    uma: string;
    /** Depois dos outros números: "3 estornos sem par". */
    varias: string;
    situacao?: Situacao;
};

/** Os grupos de uma rodada que não comparou as bases (`domain/constants.py`). */
const GRUPOS: readonly Grupo[] = [
    { grupo: "Conciliado_Estorno", id: "estornadas", nome: "Estornadas", uma: "Estornada", varias: "estornadas", situacao: "conc" },
    {
        grupo: "Documentos estornados",
        id: "sem-par",
        nome: "Estorno sem par",
        uma: "Estorno sem par",
        varias: "estornos sem par",
        situacao: "nav",
    },
    { grupo: "NF Cancelada", id: "canceladas", nome: "Canceladas", uma: "Cancelada", varias: "canceladas", situacao: "nav" },
    { grupo: "Valor ilegível", id: "ilegivel", nome: "Valor ilegível", uma: "Valor ilegível", varias: "valores ilegíveis", situacao: "nav" },
    { grupo: "", id: "sem-marca", nome: "Sem marca", uma: "Sem marca", varias: "sem marca" },
];

export const nomeDoGrupo = (grupo: string | null) => GRUPOS.find((g) => g.grupo === (grupo ?? ""))?.uma ?? grupo;

/** "32 estornadas, 1 estorno sem par, 1.001 sem marca" */
export function gruposContados(notas: Record<string, number>): string {
    const conhecidos = GRUPOS.filter(({ grupo }) => notas[grupo] > 0).map(
        ({ grupo, uma, varias }) => `${inteiro(notas[grupo])} ${notas[grupo] === 1 ? uma.toLowerCase() : varias}`,
    );
    const outros = Object.keys(notas).filter((grupo) => !GRUPOS.some((g) => g.grupo === grupo));
    return [...conhecidos, ...outros.map((grupo) => `${inteiro(notas[grupo])} em ${grupo}`)].join(", ");
}

/** `existem` são os grupos do lado sem busca nenhuma, e `achados`, as contagens com a busca de agora. */
export function filtrosDosGrupos(existem: Record<string, number>, achados: Record<string, number> | null, lado: Lado): Filtro[] {
    const quantos = (grupo: string) => achados && (achados[grupo] ?? 0);
    const outros = Object.keys(existem).filter((grupo) => !GRUPOS.some((g) => g.grupo === grupo));
    return [
        ...GRUPOS.filter(({ grupo }) => grupo in existem).map(({ grupo, id, nome, situacao }) => ({
            id,
            nome,
            total: quantos(grupo),
            situacao,
            pedido: { grupo, lado },
        })),
        ...outros.map((grupo) => ({ id: grupo, nome: grupo, total: quantos(grupo), pedido: { grupo, lado } })),
        { ...TODAS, total: achados && Object.values(achados).reduce((soma, n) => soma + n, 0), pedido: { lado } },
    ];
}

/** O filtro do endereço ou, sem ele, o primeiro que tem notas. */
export function escolherFiltro(filtros: Filtro[], id: string | null): Filtro {
    return filtros.find((f) => f.id === id) ?? filtros.find((f) => f.total) ?? filtros.at(-1)!;
}
