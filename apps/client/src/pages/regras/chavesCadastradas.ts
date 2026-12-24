import { LADOS, NOME_DO_LADO, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { semEnvelope } from "@/lib/envelope";
import { deleteKeysPair, fetchKeysPairs, getKeysPair } from "@/services/keysPairsService";
import { deleteKey, fetchKeys, getKey } from "@/services/keysService";
import type { Gravada } from "./tipos";

/*
 * Uma chave, para a pessoa, são as colunas dos dois lados. No banco são três registros: a chave de cada lado e o par
 * que as une. A chave de um lado que não está em nenhum par é a avulsa.
 */

/** As colunas de um lado, como o app as guarda. */
export type ChaveDoLado = { id: number; nome?: string | null; descricao?: string | null; base_tipo?: string | null; base_subtipo?: string | null; columns: string[]; created_at?: string | null };

/** Quem usa um par. */
export type Uso = { tipo: "conciliacao" | "atribuicao"; id: number; nome: string };

/** O que se abre em `/regras/chaves`: um par ou uma avulsa. Um lado nulo é o que falta. */
export type ChaveCadastrada = Gravada & {
    descricao?: string | null;
    contabil_key_id?: number | null;
    fiscal_key_id?: number | null;
    contabil_key?: ChaveDoLado | null;
    fiscal_key?: ChaveDoLado | null;
    usos?: Uso[];
};

export const CAMPO_DO_LADO = { a: "contabil_key", b: "fiscal_key" } as const satisfies Record<Lado, keyof ChaveCadastrada>;

/** A avulsa entra na lista, e no endereço, com o id negativo: ela e um par podem ter o mesmo número. */
export const ehAvulsa = ({ id }: Pick<ChaveCadastrada, "id">) => id < 0;

/** O app só aceita num par a chave do tipo daquele lado. As de antes dessa conferência podem estar trocadas. */
export const ladoCerto = (chave: ChaveDoLado, lado: Lado) => chave.base_tipo?.toUpperCase() === TIPO_DO_LADO[lado];

/** A chave como a lista e a tela a esperam, com o lado que falta dito. */
export function montada(chave: ChaveCadastrada): ChaveCadastrada {
    const faltam = LADOS.filter((lado) => !chave[CAMPO_DO_LADO[lado]]).map((lado) => NOME_DO_LADO[lado]);
    return { ...chave, detalhe: faltam.length === 2 ? "faltam os dois lados" : faltam.length === 1 ? `falta o lado ${faltam[0]}` : undefined };
}

export function avulsa(chave: ChaveDoLado): ChaveCadastrada {
    const { id, nome, descricao, created_at } = chave;
    const fiscal = ladoCerto(chave, "b");
    return montada({ id: -id, nome, descricao, created_at, contabil_key: fiscal ? null : chave, fiscal_key: fiscal ? chave : null });
}

const cita = (par: ChaveCadastrada, chave: number) => par.contabil_key_id === chave || par.fiscal_key_id === chave;

export type Listas = { pares: ChaveCadastrada[]; chaves: ChaveDoLado[] };

/** O que está no banco agora: os pares e as chaves de cada lado. */
export async function lerListas(): Promise<Listas> {
    const [pares, chaves] = await Promise.all([fetchKeysPairs(), fetchKeys()]);
    return { pares: semEnvelope<ChaveCadastrada[] | undefined>(pares) ?? [], chaves: semEnvelope<ChaveDoLado[] | undefined>(chaves) ?? [] };
}

export const soltas = ({ pares, chaves }: Listas) => chaves.filter(({ id }) => !pares.some((par) => cita(par, id)));

/** Os pares e as avulsas, uma lista só. */
export async function buscarChaves(): Promise<{ data: ChaveCadastrada[] }> {
    const listas = await lerListas();
    return { data: [...listas.pares.map(montada), ...soltas(listas).map(avulsa)] };
}

/** O par em que uma avulsa entrou, se outra janela já a completou. */
export const completadaEm = (chave: Pick<ChaveCadastrada, "id">, todas: ChaveCadastrada[]) => (ehAvulsa(chave) ? todas.find((outra) => !ehAvulsa(outra) && cita(outra, -chave.id)) : undefined);

export async function lerChave(id: number): Promise<{ data: ChaveCadastrada }> {
    if (id > 0) return { data: montada(semEnvelope(await getKeysPair(id))) };
    const [chave, todas] = await Promise.all([getKey(-id), buscarChaves()]);
    // Completada, ela não existe mais como avulsa: outro par com ela a deixaria nas duas.
    if (completadaEm({ id }, todas.data)) throw { response: { status: 404 } };
    return { data: avulsa(semEnvelope(chave)) };
}

export const excluirChave = (id: number) => (id > 0 ? deleteKeysPair(id) : deleteKey(-id));
