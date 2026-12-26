import { BASE_DO_LADO, LADOS, rotuloDaBase, type Lado } from "@/lib/bases";
import { inteiro } from "@/lib/formato";
import { cadaPeriodo, emLista } from "@/lib/periodo";
import { emOrdemDeEnvio } from "./basesDaNova";
import { usaLado, type Escolha } from "./escolhaInicial";

/** O que cada etapa faz, na ordem da tela. `verbo` continua as frases "Vai" e "Só". */
export const PASSOS = [
    { id: "conciliacao", nome: "Conciliar as duas bases", detalhe: "Compara a contábil com a fiscal", regra: "conciliação", verbo: "conciliar" },
    { id: "estorno", nome: "Marcar estornos", detalhe: "Só na base contábil", regra: "estorno", verbo: "marcar estornos" },
    { id: "cancelamento", nome: "Separar notas canceladas", detalhe: "Só na base fiscal", regra: "cancelamento", verbo: "separar notas canceladas" },
] as const satisfies ReadonlyArray<{ id: EtapaConciliacao; nome: string; detalhe: string; regra: string; verbo: string }>;

export const DO_LADO = {
    a: { titulo: "Contábil", base: BASE_DO_LADO.a, uma: "contábil", varias: "contábeis" },
    b: { titulo: "Fiscal", base: BASE_DO_LADO.b, uma: "fiscal", varias: "fiscais" },
} as const;

const verboDe = (etapa: EtapaConciliacao) => PASSOS.find((p) => p.id === etapa)!.verbo;

/** Por que o lado está apagado: "Só marcar estornos não usa a base fiscal." */
export function motivoDoLado(etapas: EtapaConciliacao[], lado: Lado): string | null {
    return usaLado(etapas, lado) ? null : `Só ${verboDe(etapas[0])} não usa a ${DO_LADO[lado].base}.`;
}

/** Sem regra de conciliação, a base do lado que nenhuma etapa usa ainda serve para isto. */
export const MARQUE_PARA_MONTAR = "Marque uma base para montar a regra de conciliação pelos dados.";

/** Com mais de uma marcada de um lado, quais são: numa lista comprida, nem todas estão à vista. */
export function basesJuntas(bases: Base[]): string {
    const meses = cadaPeriodo(bases.flatMap((b) => b.periodoChave ?? []));
    // O mês basta; o que não é mês e ano precisa do nome.
    const outras = emOrdemDeEnvio(bases.filter((b) => !b.periodoChave)).map(rotuloDaBase);
    const comConta = [...new Set(outras)].map((rotulo) => {
        const quantas = outras.filter((r) => r === rotulo).length;
        return quantas > 1 ? `${rotulo} (${quantas} bases)` : rotulo;
    });
    const quais = [...meses, ...comConta];
    // Com lista dentro da lista, a vírgula e o "e" não diriam onde uma termina.
    const lista = quais.some((q) => /, | e /.test(q)) ? quais.join("; ") : emLista(quais);
    return `${bases.length} bases marcadas entram juntas, como uma só: ${lista}.`;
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
        regras.length > 0 && `Falta escolher a regra ${emLista(regras.map((r, i) => (i === 0 ? r : `a ${r}`)))}.`,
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
