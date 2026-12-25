import { NOME_DO_LADO, type Lado } from "@/lib/bases";
import { emLista } from "@/lib/periodo";
import type { KeyRow } from "@/types/configs";
import { oTipo } from "./tipos";
import { naLinha, novaLinha, type Problema } from "./useFormulario";
import type { LadoDaRegra } from "./useLadoDaRegra";
import { nomeDaRegra } from "./useRegras";

type ChaveDoLado = { id: number; nome?: string | null; columns: string[] };
/** Como a lista de chaves e a regra trazem: um lado é nulo se a chave dele foi excluída. */
export type Par = { id: number; nome?: string | null; contabil_key?: ChaveDoLado | null; fiscal_key?: ChaveDoLado | null };
/** Uma chave da regra, como está no banco. */
export type ChaveGravada = {
    key_identifier: string;
    keys_pair_id: number | null;
    contabil_key_id: number | null;
    fiscal_key_id: number | null;
    ordem?: number;
    keys_pair?: Par | null;
    contabil_key?: ChaveDoLado | null;
    fiscal_key?: ChaveDoLado | null;
};
type Colunas = Record<string, string[]> | null;
/** O que a regra gravada diz das chaves dela. As colunas são as que valem hoje ou, da chave excluída, as que ela tinha. */
type ChavesGravadas = { keys?: ChaveGravada[]; chaves_contabil?: Colunas; chaves_fiscal?: Colunas };

const LINHA = { key_identifier: "", keys_pair_id: null, contabil_key_id: null, fiscal_key_id: null };
export const chaveNova = (): KeyRow => ({ ...LINHA, id: novaLinha(), mode: "pair" });

/** As linhas de uma regra do banco, sem dizer nada que mude a cada vez que ela é lida. */
export function linhasDaRegra({ keys, chaves_contabil, chaves_fiscal }: ChavesGravadas): KeyRow[] {
    if (keys?.length) {
        return keys.map(({ key_identifier, keys_pair_id, contabil_key_id, fiscal_key_id, ordem }, i) => ({
            id: String(i),
            key_identifier,
            mode: keys_pair_id ? "pair" : "separate",
            keys_pair_id,
            contabil_key_id,
            fiscal_key_id,
            ordem,
        }));
    }
    // De antes das chaves cadastradas: só as colunas foram gravadas.
    const nomes = Object.keys({ ...chaves_contabil, ...chaves_fiscal });
    if (nomes.length === 0) return [{ ...LINHA, id: "0", mode: "pair" }];
    return nomes.map((key_identifier, i) => ({ ...LINHA, id: String(i), key_identifier, mode: "separate" }));
}

type ChaveEnviada = { key_identifier: string; keys_pair_id?: number; contabil_key_id?: number; fiscal_key_id?: number; ordem: number };

/** A prioridade é o lugar na tela. As chaves separadas saem como entraram. */
export const paraEnvio = (linhas: KeyRow[]): ChaveEnviada[] =>
    linhas.map(({ mode, keys_pair_id, contabil_key_id, fiscal_key_id }, i) => ({
        key_identifier: `CHAVE_${i + 1}`,
        ...(mode === "pair" ? { keys_pair_id } : { contabil_key_id, fiscal_key_id }),
        ordem: i + 1,
    }));

export const nomeDoPar = (par: Par) => nomeDaRegra(par, oTipo("chaves"));

export type Chave = {
    linha: KeyRow;
    /** Vazio enquanto nada foi escolhido. */
    nome: string;
    colunas: Record<Lado, string[]>;
    /**
     * As colunas de cada lado que são da própria regra, por não haver chave cadastrada: os outros nomes delas também são
     * dela. A fiscal sem as próprias mostra as da contábil, só pelos nomes guardados antes para elas (`colunas_na_b`): o
     * app não concilia com uma regra assim (`verificacao.conferir_chaves`).
     */
    daRegra: Record<Lado, string[]>;
    /** Falta ela, ou a de um dos lados. */
    excluida: boolean;
};

const mesmas = (x: KeyRow, y: ChaveGravada) =>
    x.keys_pair_id === y.keys_pair_id && x.contabil_key_id === y.contabil_key_id && x.fiscal_key_id === y.fiscal_key_id;

/** O nome e as colunas da chave de uma linha. `pares`: os cadastrados, se já chegaram. */
export function chaveDaLinha(linha: KeyRow, pares: Par[] | undefined, regra: ChavesGravadas | undefined): Chave {
    const { keys_pair_id, contabil_key_id, fiscal_key_id, key_identifier } = linha;
    const semCadastro = linha.mode === "separate" && !(contabil_key_id && fiscal_key_id);
    const gravada = regra?.keys?.find((k) => mesmas(linha, k));
    const par = keys_pair_id ? (pares?.find((p) => p.id === keys_pair_id) ?? gravada?.keys_pair) : null;
    const guardadas = semCadastro ? key_identifier : gravada?.key_identifier;
    const colunas = (chave?: ChaveDoLado | null, daRegra?: Colunas) => (chave?.columns.length ? chave.columns : (daRegra?.[guardadas ?? ""] ?? []));
    const { contabil_key: a, fiscal_key: b } = (keys_pair_id ? par : gravada) ?? {};

    const nome = () => {
        if (semCadastro) return "Chave antiga";
        if (!keys_pair_id) return linha.mode === "pair" ? "" : [a, b].map((c) => c?.nome || "Chave excluída").join(" e ");
        return par ? nomeDoPar(par) : "Chave excluída";
    };
    const doLado = { a: colunas(a, regra?.chaves_contabil), b: colunas(b, regra?.chaves_fiscal) };
    return {
        linha,
        nome: nome(),
        colunas: doLado,
        daRegra: { a: a?.columns.length ? [] : doLado.a, b: b?.columns.length ? [] : doLado.b.length ? doLado.b : doLado.a },
        excluida: !semCadastro && !!(keys_pair_id || contabil_key_id) && !(a && b),
    };
}

export type CamposDasChaves = { nome: string; base_contabil_id: number | null; base_fiscal_id: number | null; chaves: KeyRow[] };

/** O campo de uma linha: é nele que ficam o foco e o que há de errado com a chave. */
export const campoDaChave = ({ id }: KeyRow) => naLinha("chaves", id, "keys_pair_id");

const quantas = (n: number) => `${n} ${n === 1 ? "coluna" : "colunas"}`;

/** Um par antigo com mais colunas de um lado. O motor junta as de cada lado num texto só, e eles não ficam iguais. */
export function colunasDesiguais({ colunas: { a, b } }: Pick<Chave, "colunas">): string | undefined {
    if (!a.length || !b.length || a.length === b.length) return undefined;
    return `São ${quantas(a.length)} na contábil e ${b.length} na fiscal. Assim, ela quase nunca casa.`;
}

/** "a coluna Valor", "as colunas Nota e Valor". Com um título que ainda não se sabe, não diz: o nome interno não serviria. */
export function quaisColunas(titulos: Array<string | null>): string {
    if (titulos.some((t) => t == null)) return "todas as colunas desta chave";
    return `${titulos.length === 1 ? "a coluna" : "as colunas"} ${emLista(titulos as string[])}`;
}

/** `lados`: o contábil e o fiscal, nesta ordem. */
export function problemasDasChaves(chaves: Chave[], lados: LadoDaRegra[]): Problema<CamposDasChaves>[] {
    const iguais = (x: KeyRow, y: KeyRow) => !!x.keys_pair_id && x.keys_pair_id === y.keys_pair_id;
    return chaves.flatMap((chave, i): Problema<CamposDasChaves>[] => {
        const { linha, nome, colunas, excluida } = chave;
        const campo = campoDaChave(linha);
        if (linha.mode === "pair" && !linha.keys_pair_id) return [{ campo, texto: "Escolha a chave." }];
        if (linha.mode === "separate" && !(linha.contabil_key_id && linha.fiscal_key_id)) {
            return [{ campo, texto: "Esta chave não está cadastrada. Para salvar a regra, escolha uma da lista.", jaDito: true, sempre: true }];
        }
        const vazios = lados.filter(({ lado }) => colunas[lado].length === 0);
        if (vazios.length > 0) {
            const de = vazios.length === 2 ? "dos dois lados" : `do lado ${NOME_DO_LADO[vazios[0].lado]}`;
            const comeco = excluida ? `Esta chave foi excluída e não deixou colunas ${de}` : `Esta chave não tem colunas ${de}`;
            return [{ campo, texto: `${comeco}. Sem elas a conciliação não roda. Escolha outra.`, jaDito: true }];
        }
        if (excluida) {
            return [{ campo, texto: "Esta chave foi excluída. A regra continua valendo com as colunas que ela tinha. Para trocar, escolha outra.", jaDito: true }];
        }
        const antes = chaves.findIndex((outra) => iguais(outra.linha, linha));
        if (antes >= 0 && antes < i) {
            const texto = `${nome} já é a ${antes + 1}ª chave desta regra. Escolha outra.`;
            return [{ campo, texto, jaDito: true, por: chaves.filter((outra) => iguais(outra.linha, linha)).map((outra) => campoDaChave(outra.linha)) }];
        }
        return lados.flatMap(({ lado, faltam, tituloDaColuna }): Problema<CamposDasChaves>[] => {
            const fora = faltam(colunas[lado]);
            if (fora.length === 0) return [];
            return [
                {
                    campo,
                    lado,
                    texto: `A base ${NOME_DO_LADO[lado]} não tem ${quaisColunas(fora.map(tituloDaColuna))}. Escolha outra chave ou outra base.`,
                    jaDito: true,
                    por: [lado === "a" ? "base_contabil_id" : "base_fiscal_id"],
                },
            ];
        });
    });
}
