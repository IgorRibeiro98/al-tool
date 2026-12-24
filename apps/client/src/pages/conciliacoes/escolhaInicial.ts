import { ETAPAS, usaBaseContabil, usaBaseFiscal } from "@/lib/etapas";
import { nomeSugerido } from "@/lib/periodo";
import { LADOS, type Lado } from "../resultado/filtros";
import { nomeDaBase, podeUsar, rotuloDaBase, TIPO_DO_LADO } from "./basesDaNova";

export type Regras = {
    conciliacao: ConfigConciliacao[];
    estorno: ConfigEstorno[];
    cancelamento: ConfigCancelamento[];
    mapeamento: ConfigMapeamento[];
};
type TipoDeRegra = keyof Regras;
type Regra = { id: number; nome?: string | null; ativa?: unknown };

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
};

export const nomeDaRegra = (r: Regra) => r.nome || `Regra ${r.id}`;

/** O SQLite não tem booleano: `ativa` chega como 0 ou 1. Conciliação e mapeamento não têm o campo. */
export const ativas = (regras: Regras, tipo: TipoDeRegra): Regra[] =>
    (regras[tipo] as Regra[]).filter((r) => r.ativa == null || !!r.ativa);

/** O lado que alguma etapa usa. Sem etapa nenhuma, ainda não se sabe, e os dois contam. */
export const usaLado = (etapas: EtapaConciliacao[], lado: Lado) =>
    etapas.length === 0 || (lado === "a" ? usaBaseContabil(etapas) : usaBaseFiscal(etapas));

/** O nome vem das contábeis; das fiscais, só quando elas são as únicas usadas. */
export function sugestaoDeNome(etapas: EtapaConciliacao[], bases: Record<Lado, Array<Pick<Base, "id" | "nome" | "periodoChave">>>): string {
    const daVez = usaLado(etapas, "a") ? bases.a : bases.b;
    return nomeSugerido(daVez.map((b) => ({ nome: nomeDaBase(b), periodoChave: b.periodoChave ?? null })));
}

const usada = (job: JobConciliacao | undefined, tipo: TipoDeRegra) => {
    const etapa = tipo === "mapeamento" ? "conciliacao" : tipo;
    return job?.etapas.includes(etapa) ? (job[`config_${tipo}_id`] ?? undefined) : undefined;
};

/** As bases que a pessoa marcou ficam no endereço, e valem mais que as da conciliação repetida. */
const basesNoEndereco = (url: URLSearchParams) => LADOS.some((l) => url.has(l));

const existeNoLado = (bases: Base[], id: number, lado: Lado) => bases.find((b) => b.id === id && b.tipo === TIPO_DO_LADO[lado]);

/** Com o que a tela abre: o endereço, a conciliação repetida ou, sem elas, o costume da última. */
export function escolhaInicial({ url, bases, regras, ultima, de }: Partida): Escolha {
    const marcadas = (lado: Lado) => {
        const pedidas = de && !basesNoEndereco(url) ? (de.bases?.[lado] ?? []).map((b) => b.id) : url.getAll(lado).map(Number);
        return [...new Set(pedidas)].filter((id) => {
            const base = existeNoLado(bases, id, lado);
            return base && podeUsar(base);
        });
    };
    const regraDe = (tipo: TipoDeRegra) => {
        const opcoes = ativas(regras, tipo);
        // O mapeamento é opcional: quem repete uma conciliação não ganha um que ela não tinha.
        const exata = tipo === "mapeamento" && de?.etapas.includes("conciliacao");
        if (opcoes.length === 1 && !exata) return opcoes[0].id;
        return opcoes.find((r) => r.id === usada(de ?? ultima, tipo))?.id;
    };
    const vemMarcada = (etapa: EtapaConciliacao) => {
        const quantas = ativas(regras, etapa).length;
        if (quantas === 0) return false;
        if (de) return de.etapas.includes(etapa);
        if (quantas === 1) return true;
        return ultima ? ultima.etapas.includes(etapa) : etapa === "conciliacao";
    };

    const nome = de?.nome ?? "";
    return {
        nome: de && nome === sugestaoDeNome(de.etapas, de.bases ?? { a: [], b: [] }) ? "" : nome,
        etapas: ETAPAS.map((e) => e.id).filter(vemMarcada),
        a: marcadas("a"),
        b: marcadas("b"),
        conciliacao: regraDe("conciliacao"),
        estorno: regraDe("estorno"),
        cancelamento: regraDe("cancelamento"),
        mapeamento: regraDe("mapeamento"),
    };
}

const O_QUE_E: Record<TipoDeRegra, string> = {
    conciliacao: "A regra de conciliação foi excluída",
    estorno: "A regra de estorno foi excluída",
    cancelamento: "A regra de cancelamento foi excluída",
    mapeamento: "O mapeamento foi excluído",
};

/** O que a conciliação repetida usava e não volta, uma frase para cada. */
export function ficouDeFora(partida: Partida & { de: JobConciliacao }): string[] {
    const { url, bases, regras, de } = partida;
    const frases: string[] = [];
    if (!basesNoEndereco(url)) {
        for (const lado of LADOS.filter((l) => usaLado(de.etapas, l))) {
            const eram = de.bases?.[lado] ?? [];
            // Antes de rodar, a API só sabe as bases se todas ainda existem.
            if (eram.length === 0) frases.push(`A base ${lado === "a" ? "contábil" : "fiscal"} dela não foi encontrada. Marque de novo.`);
            for (const era of eram) {
                const base = existeNoLado(bases, era.id, lado);
                if (!base) frases.push(`A base ${rotuloDaBase(era)} não existe mais e ficou de fora.`);
                else if (!podeUsar(base)) frases.push(`A base ${rotuloDaBase(era)} não foi lida e ficou de fora.`);
            }
        }
    }
    const escolha = escolhaInicial(partida);
    for (const tipo of ["conciliacao", "estorno", "cancelamento", "mapeamento"] as const) {
        const id = usada(de, tipo);
        if (!id || ativas(regras, tipo).some((r) => r.id === id)) continue;
        const inativa = (regras[tipo] as Regra[]).find((r) => r.id === id);
        const motivo = inativa ? `A regra ${nomeDaRegra(inativa)} está inativa` : O_QUE_E[tipo];
        const nova = ativas(regras, tipo).find((r) => r.id === escolha[tipo]);
        frases.push(`${motivo} e ficou de fora.${nova ? ` Entrou ${nomeDaRegra(nova)}, a única ativa.` : ""}`);
    }
    return frases;
}
