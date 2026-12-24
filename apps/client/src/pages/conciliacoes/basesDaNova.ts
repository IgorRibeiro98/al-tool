import { inteiro } from "@/lib/formato";
import { rotuloPeriodo } from "@/lib/periodo";
import type { Lado } from "../resultado/filtros";

export const TIPO_DO_LADO = { a: "CONTABIL", b: "FISCAL" } as const satisfies Record<Lado, BaseType>;

export const nomeDaBase = (b: Pick<Base, "id" | "nome">) => b.nome || `Base ${b.id}`;

/** Como a API chama a base nas `faltas`: "Razão, 11/2025". */
export const rotuloDaBase = (b: Pick<Base, "id" | "nome" | "periodo">) => [nomeDaBase(b), b.periodo].filter(Boolean).join(", ");

export const lendo = (b: Base) => !!b.ingest_in_progress;

/** Se a última leitura falhou, mas há uma anterior, a base continua valendo com os dados dela. */
export const podeUsar = (b: Base) => lendo(b) || !!b.tabela_sqlite;

/** Quantas linhas ela tem, se já dá para saber. */
export const linhasDaBase = (b: Base) => (lendo(b) ? null : (b.rowCount ?? null));

/** "12/2025, 283 linhas" */
export function detalheDaBase(b: Base): string {
    const periodo = b.periodoChave ? rotuloPeriodo(b.periodoChave) : b.periodo?.trim() || "Sem período";
    if (lendo(b)) return `${periodo}. Lendo o arquivo`;
    const linhas = linhasDaBase(b);
    return linhas == null ? periodo : `${periodo}, ${inteiro(linhas)} ${linhas === 1 ? "linha" : "linhas"}`;
}

/** Por que ela não pode ser marcada. */
export function impedimento(b: Base): string | null {
    if (podeUsar(b)) return null;
    if (b.ingest_status !== "FAILED") return "O arquivo ainda não foi lido. Abra Bases para ler.";
    return ["A leitura do arquivo falhou", b.ingest_job?.erro].filter(Boolean).join(": ");
}

const grupo = (b: Base) => (b.periodoChave ? 0 : b.periodo?.trim() ? 1 : 2);

/** Do período mais novo ao mais antigo; depois os que não são mês e ano; por fim, as sem período. */
export function basesDoLado(bases: Base[], lado: Lado): Base[] {
    return bases
        .filter((b) => b.tipo === TIPO_DO_LADO[lado])
        .sort(
            (x, y) =>
                grupo(x) - grupo(y) ||
                (y.periodoChave ?? "").localeCompare(x.periodoChave ?? "") ||
                nomeDaBase(x).localeCompare(nomeDaBase(y), "pt-BR") ||
                y.id - x.id,
        );
}

const simples = (texto: string) =>
    texto
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase();

/** O texto está no nome ou no período, sem ligar para acento nem maiúscula. */
export function achada(b: Base, texto: string): boolean {
    return simples(`${nomeDaBase(b)} ${b.periodo ?? ""} ${detalheDaBase(b)}`).includes(simples(texto.trim()));
}
