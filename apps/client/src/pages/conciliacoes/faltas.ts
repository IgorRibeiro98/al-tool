import type { FaltaDeColuna } from "@/services/conciliacaoService";
import { rotuloDaBase } from "./basesDaNova";
import type { Escolha } from "./escolhaInicial";
import { regraDaFalta } from "./textosDaNova";

/** Uma coluna que falta, com a base da tela e a regra que a pedem. */
export type Falta = FaltaDeColuna & {
    /** Nulo: a tela não reconheceu a base pelo nome. */
    baseId: number | null;
    tipo: EtapaConciliacao;
    regraId: number;
};

export function situarFaltas(faltas: FaltaDeColuna[], escolha: Escolha, bases: Base[]): Falta[] {
    return faltas.map((falta) => {
        const comEsseNome = bases.filter((b) => escolha[falta.lado].includes(b.id) && rotuloDaBase(b) === falta.base);
        const tipo = regraDaFalta(falta, escolha.etapas);
        return { ...falta, baseId: comEsseNome.length === 1 ? comEsseNome[0].id : null, tipo, regraId: escolha[tipo]! };
    });
}

/** A falta vale enquanto a base dela e a regra que a pediu são as mesmas. */
export function aindaFalta(falta: Falta, antes: Escolha, depois: Escolha): boolean {
    const mesmaBase = falta.baseId == null ? antes[falta.lado] === depois[falta.lado] : depois[falta.lado].includes(falta.baseId);
    return mesmaBase && depois.etapas.includes(falta.tipo) && depois[falta.tipo] === falta.regraId;
}
