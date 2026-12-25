import type { FaltaDeColuna } from "@/services/conciliacaoService";
import type { Escolha } from "./escolhaInicial";

/** A escolhida numa etapa. */
export type RegraQuePede = { tipo: EtapaConciliacao; id: number };
/** Uma coluna que falta, com as regras que a pediam. */
export type Falta = Omit<FaltaDeColuna, "regras"> & { regras: RegraQuePede[] };

export const comAsRegras = (faltas: FaltaDeColuna[], escolha: Escolha): Falta[] =>
    faltas.map((falta) => ({ ...falta, regras: falta.regras.map((tipo) => ({ tipo, id: escolha[tipo]! })) }));

/** Uma falta vale enquanto a base continua marcada e alguma das regras que a pediram é a mesma. */
export function aindaFaltam(faltas: Falta[], escolha: Escolha): Falta[] {
    return faltas
        .filter((f) => escolha[f.lado].includes(f.baseId))
        .map((f) => ({ ...f, regras: f.regras.filter(({ tipo, id }) => escolha.etapas.includes(tipo) && escolha[tipo] === id) }))
        .filter((f) => f.regras.length > 0);
}
