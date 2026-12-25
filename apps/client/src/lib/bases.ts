import { inteiro } from "./formato";
import { rotuloPeriodo } from "./periodo";
import { criacaoDosRepetidos } from "./repetidos";

/** Os dois lados da conta: `a` é a contábil, `b` é a fiscal. */
export type Lado = "a" | "b";
export const LADOS: Lado[] = ["a", "b"];
export const outroLado = (lado: Lado) => LADOS.find((l) => l !== lado)!;

export const TIPO_DO_LADO = { a: "CONTABIL", b: "FISCAL" } as const satisfies Record<Lado, BaseType>;
/** Como o lado aparece no nome dos campos e nas frases. */
export const NOME_DO_LADO = { a: "contábil", b: "fiscal" } as const satisfies Record<Lado, string>;
export const ladoDaBase = (b: Pick<Base, "tipo">): Lado => (b.tipo === TIPO_DO_LADO.b ? "b" : "a");
export const BASE_DO_LADO = { a: "base contábil", b: "base fiscal" } as const satisfies Record<Lado, string>;

type ComNome = Pick<Base, "id" | "nome">;
type ComPeriodo = Pick<Base, "periodo" | "periodoChave">;

export const nomeDaBase = (b: ComNome) => b.nome || `Base ${b.id}`;

/** "12/2025", como quer que tenha sido digitado; o que não é mês e ano, sem mudar nada; nulo sem período. */
export const periodoDaBase = (b: ComPeriodo) => (b.periodoChave ? rotuloPeriodo(b.periodoChave) : b.periodo?.trim() || null);

/** "Razão, 11/2025" */
export const rotuloDaBase = (b: ComNome & ComPeriodo) => [nomeDaBase(b), periodoDaBase(b)].filter(Boolean).join(", ");

export const porNome = (x: ComNome, y: ComNome) => nomeDaBase(x).localeCompare(nomeDaBase(y), "pt-BR");

type NaOrdem = ComNome & ComPeriodo;
const grupo = (b: NaOrdem) => (b.periodoChave ? 0 : b.periodo?.trim() ? 1 : 2);
/** Primeiro as que têm mês e ano; depois as de outro período; por fim, as sem período. */
export const porTipoDePeriodo = (x: NaOrdem, y: NaOrdem) => grupo(x) - grupo(y);

/** Do período mais novo ao mais antigo. */
export const maisNovaPrimeiro = (x: NaOrdem, y: NaOrdem) =>
    porTipoDePeriodo(x, y) || (y.periodoChave ?? "").localeCompare(x.periodoChave ?? "") || porNome(x, y) || y.id - x.id;

/** Quando foram importadas as que têm nome, período e lado iguais aos de outra: na tela, nada mais as distingue. */
export const importacaoDasRepetidas = (bases: Base[]) =>
    criacaoDosRepetidos(bases.map((b) => ({ id: b.id, nome: [nomeDaBase(b), periodoDaBase(b), b.tipo].join("\n"), created_at: b.created_at })));

/** Para escolher uma: da mais nova à mais antiga, com o que distingue cada uma das de mesmo nome. */
export function basesParaEscolher(bases: Base[]) {
    const importadas = importacaoDasRepetidas(bases);
    return [...bases].sort(maisNovaPrimeiro).map((b) => {
        const importada = importadas.get(b.id);
        const detalhe = [periodoDaBase(b) ?? "Sem período", importada && `importada em ${importada}`].filter(Boolean).join(", ");
        return { id: b.id, nome: nomeDaBase(b), detalhe };
    });
}

/** Na fila ou sendo lida. */
export const lendo = (b: Base) => !!b.ingest_in_progress;

/** Algo em curso pode mudá-la: a leitura, uma conciliação, ou uma atribuição que escreve nela. */
export const podeMudar = (b: Base) => lendo(b) || !!b.pode_mudar;

/** Nunca foi lida, e nada impede: é a que a leitura automática pega. A que falhou espera a pessoa pedir. */
export const prontaParaLer = (b: Base) => b.conversion_status === "READY" && !b.tabela_sqlite && !lendo(b) && b.ingest_status !== "FAILED";

/** Quantas linhas ela tem, se já dá para saber. */
export const linhasDaBase = (b: Base) => (lendo(b) ? null : (b.rowCount ?? null));

/** "1.034 linhas" */
export const quantasLinhas = (n: number) => `${inteiro(n)} ${n === 1 ? "linha" : "linhas"}`;

/** Lida antes, falhou ao ler de novo: a base continua valendo com os dados que tinha. */
export const releituraFalhou = (b: Base) => !lendo(b) && !!b.tabela_sqlite && b.ingest_status === "FAILED";
export const RELEITURA_FALHOU = "A última leitura falhou. Valem os dados de antes.";
export const falhaDaReleitura = (b: Base) => [RELEITURA_FALHOU, b.ingest_job?.erro && `Motivo: ${b.ingest_job.erro}`].filter(Boolean).join(" ");

/** Para a que não tem dados: "A leitura do arquivo falhou: planilha vazia". */
export const falhaDaLeitura = (b: Base) => ["A leitura do arquivo falhou", b.ingest_job?.erro || b.conversion_error].filter(Boolean).join(": ");
