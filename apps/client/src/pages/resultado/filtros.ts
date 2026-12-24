import { LADOS, type Lado } from "@/lib/bases";
import { quantasDoGrupo, SITUACOES, totalDeNotas, type Contagem, type Situacao } from "@/lib/situacao";
import type { FiltroNotas } from "@/services/notasService";

export { LADOS, type Lado };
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

/** Os grupos de uma rodada que não comparou as bases (`domain/constants.py`). `uma` é o nome na linha. */
const GRUPOS: ReadonlyArray<{ grupo: string; id: string; nome: string; uma: string; situacao?: Situacao }> = [
    { grupo: "Conciliado_Estorno", id: "estornadas", nome: "Estornadas", uma: "Estornada", situacao: "conc" },
    { grupo: "Documentos estornados", id: "sem-par", nome: "Estorno sem par", uma: "Estorno sem par", situacao: "nav" },
    { grupo: "NF Cancelada", id: "canceladas", nome: "Canceladas", uma: "Cancelada", situacao: "nav" },
    { grupo: "Valor ilegível", id: "ilegivel", nome: "Valor ilegível", uma: "Valor ilegível", situacao: "nav" },
    { grupo: "", id: "sem-marca", nome: "Sem marca", uma: "Sem marca" },
];

export const nomeDoGrupo = (grupo: string | null) => GRUPOS.find((g) => g.grupo === (grupo ?? ""))?.uma ?? grupo;

/** "32 estornadas", "1 estorno sem par", "1.001 sem marca": na ordem dos filtros. */
export function gruposContados(notas: Record<string, number>): string[] {
    const emOrdem = [...new Set([...GRUPOS.map((g) => g.grupo), ...Object.keys(notas)])];
    return emOrdem.filter((grupo) => notas[grupo] > 0).map((grupo) => quantasDoGrupo(grupo, notas[grupo]));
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
