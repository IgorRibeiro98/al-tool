import { nomeDaBase, TIPO_DO_LADO } from "@/lib/bases";
import { ETAPAS, usaBaseContabil, usaBaseFiscal } from "@/lib/etapas";
import { nomeSugerido } from "@/lib/periodo";
import { LADOS, type Lado } from "../resultado/filtros";
import { emOrdemDeEnvio, podeUsar } from "./basesDaNova";
import type { Decisoes, Guardada } from "./guardada";

export type Regras = {
    conciliacao: ConfigConciliacao[];
    estorno: ConfigEstorno[];
    cancelamento: ConfigCancelamento[];
    mapeamento: ConfigMapeamento[];
};
export type TipoDeRegra = keyof Regras;
export type Regra = { id: number; nome?: string | null; ativa?: unknown };

export type Escolha = {
    /** Vazio: o sugerido pelas bases. */
    nome: string;
    etapas: EtapaConciliacao[];
    a: number[];
    b: number[];
    conciliacao?: number;
    estorno?: number;
    cancelamento?: number;
    mapeamento?: number;
};

export type Partida = {
    url: URLSearchParams;
    bases: Base[];
    regras: Regras;
    /** A última conciliação que terminou. */
    ultima?: JobConciliacao;
    /** A conciliação a repetir. */
    de?: JobConciliacao;
    /** O que a pessoa tinha escolhido aqui, se está voltando para a tela. */
    guardada?: Guardada;
};

export const nomeDaRegra = (r: Regra) => r.nome || `Regra ${r.id}`;

/** O SQLite não tem booleano: `ativa` chega como 0 ou 1. Conciliação e mapeamento não têm o campo. */
export const ativas = (regras: Regras, tipo: TipoDeRegra): Regra[] =>
    (regras[tipo] as Regra[]).filter((r) => r.ativa == null || !!r.ativa);

/** O lado que alguma etapa usa. Sem etapa nenhuma, ainda não se sabe, e os dois contam. */
export const usaLado = (etapas: EtapaConciliacao[], lado: Lado) =>
    etapas.length === 0 || (lado === "a" ? usaBaseContabil(etapas) : usaBaseFiscal(etapas));

/** O nome vem das contábeis; das fiscais, só quando elas são as únicas usadas. */
export function sugestaoDeNome(
    etapas: EtapaConciliacao[],
    bases: Record<Lado, Array<Pick<Base, "id" | "nome" | "periodo" | "periodoChave">>>,
): string {
    const daVez = emOrdemDeEnvio(usaLado(etapas, "a") ? bases.a : bases.b);
    return nomeSugerido(daVez.map((b) => ({ nome: nomeDaBase(b), periodoChave: b.periodoChave ?? null })));
}

/** O que a tela mostra e envia: a regra que saiu da lista com ela aberta não vale, nem a etapa que ficou sem nenhuma. */
export function vigente(escolha: Escolha, regras: Regras): Escolha {
    const seAtiva = (tipo: TipoDeRegra) => ativas(regras, tipo).find((r) => r.id === escolha[tipo])?.id;
    return {
        ...escolha,
        etapas: escolha.etapas.filter((etapa) => ativas(regras, etapa).length > 0),
        conciliacao: seAtiva("conciliacao"),
        estorno: seAtiva("estorno"),
        cancelamento: seAtiva("cancelamento"),
        mapeamento: seAtiva("mapeamento"),
    };
}

/** As bases que a pessoa marcou ficam no endereço, e valem mais que as da conciliação repetida. */
export const basesNoEndereco = (url: URLSearchParams) => LADOS.some((l) => url.has(l));

/** Sem bases no endereço: as da conciliação repetida ou, se ela não existe mais, as que ficaram guardadas dela. */
export const basesDeAntes = ({ de, guardada }: Pick<Partida, "de" | "guardada">, lado: Lado): BaseDoJob[] =>
    (de ? de.bases : guardada?.bases)?.[lado] ?? [];

export const existeNoLado = (bases: Base[], id: number, lado: Lado) => bases.find((b) => b.id === id && b.tipo === TIPO_DO_LADO[lado]);

/** Uma conciliação decidiu tudo, menos as regras do que ela não fez. */
function decisoesDaRodada(job: JobConciliacao): Decisoes {
    const comparou = job.etapas.includes("conciliacao");
    return {
        ...Object.fromEntries(ETAPAS.map(({ id }) => [id, { marcada: job.etapas.includes(id), id: job[`config_${id}_id`] ?? null }])),
        ...(comparou && { mapeamento: { marcada: true, id: job.config_mapeamento_id ?? null } }),
    };
}

/** O que já estava decidido sobre cada tipo: por quem está voltando ou, senão, pela conciliação repetida. */
export const decididas = ({ de, guardada }: Pick<Partida, "de" | "guardada">): Decisoes => ({
    ...(de && decisoesDaRodada(de)),
    ...guardada?.decisoes,
});

/** Com o que a tela abre: o que já estava decidido ou, sem isso, o costume da última conciliação. */
export function escolhaInicial({ url, bases, regras, ultima, de, guardada }: Partida): Escolha {
    const antes = decididas({ de, guardada });
    const costume = ultima ? decisoesDaRodada(ultima) : {};

    const marcadas = (lado: Lado) => {
        const pedidas = basesNoEndereco(url) ? url.getAll(lado).map(Number) : basesDeAntes({ de, guardada }, lado).map((b) => b.id);
        return [...new Set(pedidas)].filter((id) => {
            const base = existeNoLado(bases, id, lado);
            return base && podeUsar(base);
        });
    };
    const regraDe = (tipo: TipoDeRegra) => {
        const opcoes = ativas(regras, tipo);
        const decidida = antes[tipo];
        const mesma = opcoes.find((r) => r.id === decidida?.id);
        // O mapeamento é opcional: quem escolheu ficar sem não ganha um.
        if (mesma || (decidida && tipo === "mapeamento")) return mesma?.id;
        if (opcoes.length === 1) return opcoes[0].id;
        return decidida ? undefined : opcoes.find((r) => costume[tipo]?.marcada && r.id === costume[tipo]?.id)?.id;
    };
    const vemMarcada = (etapa: EtapaConciliacao) => {
        const quantas = ativas(regras, etapa).length;
        if (quantas === 0) return false;
        if (antes[etapa]) return antes[etapa].marcada;
        if (quantas === 1) return true;
        return ultima ? ultima.etapas.includes(etapa) : etapa === "conciliacao";
    };
    const nome = () => {
        if (guardada) return guardada.nome ?? "";
        const antigo = de?.nome ?? "";
        return de && antigo === sugestaoDeNome(de.etapas, de.bases ?? { a: [], b: [] }) ? "" : antigo;
    };
    return {
        nome: nome(),
        etapas: ETAPAS.map((e) => e.id).filter(vemMarcada),
        a: marcadas("a"),
        b: marcadas("b"),
        conciliacao: regraDe("conciliacao"),
        estorno: regraDe("estorno"),
        cancelamento: regraDe("cancelamento"),
        mapeamento: regraDe("mapeamento"),
    };
}
