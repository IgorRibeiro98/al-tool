import { inteiro } from "@/lib/formato";
import type { FaltaDeColuna } from "@/services/conciliacaoService";
import { LADOS, type Lado } from "../resultado/filtros";
import { usaLado, type Escolha } from "./escolhaInicial";

/** O que cada etapa faz, na ordem da tela. `verbo` continua as frases "Vai" e "Só". */
export const PASSOS = [
    { id: "conciliacao", nome: "Conciliar as duas bases", detalhe: "Compara a contábil com a fiscal", regra: "conciliação", verbo: "conciliar" },
    { id: "estorno", nome: "Marcar estornos", detalhe: "Só na base contábil", regra: "estorno", verbo: "marcar estornos" },
    { id: "cancelamento", nome: "Separar notas canceladas", detalhe: "Só na base fiscal", regra: "cancelamento", verbo: "separar notas canceladas" },
] as const satisfies ReadonlyArray<{ id: EtapaConciliacao; nome: string; detalhe: string; regra: string; verbo: string }>;

export const DO_LADO = {
    a: { titulo: "Contábil", base: "base contábil", uma: "contábil", varias: "contábeis" },
    b: { titulo: "Fiscal", base: "base fiscal", uma: "fiscal", varias: "fiscais" },
} as const;

const verboDe = (etapa: EtapaConciliacao) => PASSOS.find((p) => p.id === etapa)!.verbo;

/** Por que o lado está apagado: "Só marcar estornos não usa a base fiscal." */
export function motivoDoLado(etapas: EtapaConciliacao[], lado: Lado): string | null {
    return usaLado(etapas, lado) ? null : `Só ${verboDe(etapas[0])} não usa a ${DO_LADO[lado].base}.`;
}

/** Onde a tela mostra cada um: nos lados, nas etapas ou na regra da etapa. */
export type Problemas = Partial<Record<Lado | "etapas" | EtapaConciliacao, string>>;

export function problemasDe(escolha: Pick<Escolha, "etapas" | EtapaConciliacao>, marcadas: Record<Lado, unknown[]>, temRegra: boolean): Problemas {
    const { etapas } = escolha;
    if (etapas.length === 0) return { etapas: temRegra ? "Marque o que fazer" : "Crie uma regra para começar" };
    const problemas: Problemas = {};
    for (const lado of LADOS) {
        if (usaLado(etapas, lado) && marcadas[lado].length === 0) problemas[lado] = `Marque a ${DO_LADO[lado].base}`;
    }
    for (const { id, regra } of PASSOS) {
        if (etapas.includes(id) && !escolha[id]) problemas[id] = `Escolha a regra de ${regra}`;
    }
    return problemas;
}

const linhas = (n: number, lado: Lado) => `${inteiro(n)} ${n === 1 ? "linha" : "linhas"} ${n === 1 ? DO_LADO[lado].uma : DO_LADO[lado].varias}`;

/** A frase do rodapé. Um número que ainda não se sabe tira os dois: metade da conta enganaria. */
export function oQueVaiAcontecer(etapas: EtapaConciliacao[], quantas: Record<Lado, number | null>, problemas: Problemas): string {
    if (problemas.etapas) return problemas.etapas.startsWith("Crie") ? "Falta criar uma regra." : "Falta marcar o que fazer.";
    const lados = LADOS.filter((l) => problemas[l]);
    const regras = PASSOS.filter((p) => problemas[p.id]).map((p) => `de ${p.regra}`);
    const faltas = [
        lados.length > 0 && `Falta marcar a base ${lados.map((l) => DO_LADO[l].uma).join(" e a ")}.`,
        regras.length > 0 && `Falta escolher a regra ${emLista(regras)}.`,
    ].filter(Boolean);
    if (faltas.length > 0) return faltas.join(" ");

    const { a, b } = quantas;
    if (etapas.includes("conciliacao")) {
        if (a == null || b == null) return "Vai cruzar as linhas contábeis com as fiscais.";
        return `Vai cruzar ${linhas(a, "a")} com ${inteiro(b)} ${b === 1 ? "fiscal" : "fiscais"}.`;
    }
    const isoladas = (
        [
            ["estorno", "a"],
            ["cancelamento", "b"],
        ] as const
    ).filter(([etapa]) => etapas.includes(etapa));
    const sabeTodas = isoladas.every(([, lado]) => quantas[lado] != null);
    const partes = isoladas.map(
        ([etapa, lado]) => `${verboDe(etapa)} ${sabeTodas ? `em ${linhas(quantas[lado]!, lado)}` : `nas linhas ${DO_LADO[lado].varias}`}`,
    );
    return `Vai ${partes.join(" e ")}.`;
}

/** "de conciliação", "a de conciliação e a de estorno" sem repetir o primeiro artigo. */
const emLista = (itens: string[]) => itens.map((item, i) => (i === 0 ? item : `${i === itens.length - 1 ? " e " : ", "}a ${item}`)).join("");

/**
 * Qual regra pede a coluna que falta. A API diz os usos entre parênteses, na frase: "(Chave_01, estorno)". Coluna que
 * também é da conciliação se corrige primeiro nela.
 */
export function regraDaFalta({ lado, mensagem }: FaltaDeColuna, etapas: EtapaConciliacao[]): EtapaConciliacao {
    const isolada = lado === "a" ? "estorno" : "cancelamento";
    if (!etapas.includes("conciliacao")) return isolada;
    const usos = /\(([^()]*)\) não existe na base "/.exec(mensagem)?.[1].split(", ") ?? [];
    return usos.length > 0 && usos.every((uso) => uso === isolada) ? isolada : "conciliacao";
}
