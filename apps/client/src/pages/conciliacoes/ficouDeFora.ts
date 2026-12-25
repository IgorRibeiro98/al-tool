import { LADOS, rotuloDaBase, type Lado } from "@/lib/bases";
import { podeUsar } from "./basesDaNova";
import {
    ativas,
    basesDeAntes,
    basesNoEndereco,
    decididas,
    escolhaInicial,
    existeNoLado,
    nomeDaRegra,
    type Partida,
    type Regra,
    type TipoDeRegra,
} from "./escolhaInicial";
import { DO_LADO } from "./textosDaNova";

/** Sem o ponto final. `nomes`: os de que a frase fala, quando são vários. */
export type Aviso = { frase: string; nomes: string[] };

const O_QUE_E: Record<TipoDeRegra, string> = {
    conciliacao: "A regra de conciliação foi excluída",
    estorno: "A regra de estorno foi excluída",
    cancelamento: "A regra de cancelamento foi excluída",
    mapeamento: "O mapeamento foi excluído",
};

/** `nomes` tem um a menos para cada base de que só se sabe o número. */
function sobreBases(quantas: number, nomes: string[], lado: Lado, uma: string, varias: string): Aviso[] {
    if (quantas === 0) return [];
    if (quantas > 1) return [{ frase: `${quantas} bases ${DO_LADO[lado].varias} ${varias} e ficaram de fora`, nomes }];
    return [{ frase: `${nomes[0] ? `A base ${nomes[0]}` : `Uma ${DO_LADO[lado].base}`} ${uma} e ficou de fora`, nomes: [] }];
}

function basesDeFora(partida: Partida, lado: Lado): Aviso[] {
    const { url, bases, de, guardada } = partida;
    const pedidas = new Set(url.getAll(lado).map(Number));
    const eram = basesNoEndereco(url) ? (guardada?.bases[lado] ?? []).filter((b) => pedidas.has(b.id)) : basesDeAntes(partida, lado);
    const soOsIds = basesNoEndereco(url) ? [] : (de?.basesExcluidas?.[lado] ?? []).filter((id) => !eram.some((b) => b.id === id));
    const sumiram = eram.filter((b) => !existeNoLado(bases, b.id, lado));
    const naoLidas = eram.filter((b) => {
        const hoje = existeNoLado(bases, b.id, lado);
        return hoje && !podeUsar(hoje);
    });
    return [
        ...sobreBases(sumiram.length + soOsIds.length, sumiram.map(rotuloDaBase), lado, "não existe mais", "não existem mais"),
        ...sobreBases(naoLidas.length, naoLidas.map(rotuloDaBase), lado, "não foi lida", "não foram lidas"),
    ];
}

/** O que já estava escolhido e não vale mais: uma frase por lado ou por tipo de regra, para sobrar tela. */
export function ficouDeFora(partida: Partida): Aviso[] {
    const { regras, guardada } = partida;
    const antes = decididas(partida);
    const escolha = escolhaInicial(partida);
    const regraDeFora = (tipo: TipoDeRegra): Aviso[] => {
        // Quem não a viu na tela não tem por que saber dela.
        if (guardada?.trocadas?.some((etapa) => etapa === tipo)) return [];
        const decidida = antes[tipo];
        if (!decidida?.marcada || !decidida.id || ativas(regras, tipo).some((r) => r.id === decidida.id)) return [];
        const inativa = (regras[tipo] as Regra[]).find((r) => r.id === decidida.id);
        const motivo = inativa ? `A regra ${nomeDaRegra(inativa)} está inativa` : O_QUE_E[tipo];
        const nova = ativas(regras, tipo).find((r) => r.id === escolha[tipo]);
        return [{ frase: `${motivo} e ficou de fora${nova ? `. Entrou ${nomeDaRegra(nova)}, a única ativa` : ""}`, nomes: [] }];
    };
    return [
        ...LADOS.flatMap((lado) => basesDeFora(partida, lado)),
        ...(["conciliacao", "estorno", "cancelamento", "mapeamento"] as const).flatMap(regraDeFora),
    ];
}
