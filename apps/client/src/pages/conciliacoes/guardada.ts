import type { Lado } from "@/lib/bases";
import { ativas, type Escolha, type Regras, type TipoDeRegra } from "./escolhaInicial";
import type { NomesEscolhidos } from "./nomes";

type Decisao = { marcada: boolean; id: number | null };
/** Falta o tipo sobre o qual não havia o que decidir. */
export type Decisoes = Partial<Record<TipoDeRegra, Decisao>>;

/**
 * O que a pessoa escolheu, para quem sai (corrigir uma regra, importar uma base) e volta. Fica na entrada do
 * histórico: uma conciliação nova é outra entrada, e começa limpa.
 */
export type Guardada = {
    /** Nulo: segue as bases. */
    nome: string | null;
    decisoes: Decisoes;
    /** As marcadas. Quais são, quem diz é o endereço; isto é para dar o nome de uma que foi excluída. */
    bases: Record<Lado, BaseDoJob[]>;
    /** Os nomes de coluna escolhidos e ainda não gravados. */
    nomes?: NomesEscolhidos;
    /** As etapas cuja regra pedia a coluna de cada um deles. */
    quemPedia?: Record<string, EtapaConciliacao[]>;
    /** As etapas cuja regra não segue mais as bases. Sem isto (entrada de antes de elas seguirem), nenhuma segue. */
    tocadas?: EtapaConciliacao[];
    /** As etapas em que a tela mostrava outra regra, e não a de `decisoes`, porque segue as bases. */
    trocadas?: EtapaConciliacao[];
};

export function paraGuardar(escolha: Escolha, regras: Regras, marcadas: Record<Lado, Base[]>): Guardada {
    const tipos = (["conciliacao", "estorno", "cancelamento", "mapeamento"] as const).filter((tipo) => ativas(regras, tipo).length > 0);
    const decisao = (tipo: TipoDeRegra): Decisao => ({
        marcada: escolha.etapas.includes(tipo === "mapeamento" ? "conciliacao" : tipo),
        id: escolha[tipo] ?? null,
    });
    const doLado = (lado: Lado) =>
        marcadas[lado].map(({ id, nome, periodo, periodoChave }) => ({
            id,
            nome: nome || `Base ${id}`,
            periodo: periodo ?? null,
            periodoChave: periodoChave ?? null,
        }));
    return {
        nome: escolha.nome.trim() ? escolha.nome : null,
        decisoes: Object.fromEntries(tipos.map((tipo) => [tipo, decisao(tipo)])),
        bases: { a: doLado("a"), b: doLado("b") },
    };
}
