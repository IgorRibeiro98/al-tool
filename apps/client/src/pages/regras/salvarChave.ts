import { explicarFalha } from "@/hooks/useNotas";
import { LADOS, NOME_DO_LADO, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { semEnvelope } from "@/lib/envelope";
import { emLista } from "@/lib/periodo";
import { createKeysPair, updateKeysPair } from "@/services/keysPairsService";
import { createKey, deleteKey, updateKey } from "@/services/keysService";
import { avulsa, CAMPO_DO_LADO, ladoCerto, montada, type ChaveCadastrada, type ChaveDoLado } from "./chavesCadastradas";
import { oTipo } from "./tipos";
import { SalvaEmParte } from "./useFormulario";
import { nomeDaRegra } from "./useRegras";

/** `chaveId` nulo: a chave deste lado ainda não existe, ou a que está nele é do outro tipo e não serve. */
export type LadoChave = { chaveId: number | null; subtipo: string | null; colunas: string[] };
/** Um lado nulo continua faltando: dá para mudar a avulsa, ou o par que perdeu um lado, sem completar. */
export type RascunhoChave = { nome: string; descricao: string | null; a: LadoChave | null; b: LadoChave | null };

type CorpoDoLado = { nome: string; descricao: string | null; base_tipo: string; base_subtipo: string | null; columns: string[] };
type CorpoDoPar = { nome: string; descricao: string | null; contabil_key_id: number; fiscal_key_id: number };
/** Os pedidos de que uma chave precisa. Cada um responde com o registro como ficou. */
export type ApiChaves = {
    criarLado: (corpo: CorpoDoLado) => Promise<ChaveDoLado>;
    mudarLado: (id: number, corpo: Partial<CorpoDoLado>) => Promise<ChaveDoLado>;
    excluirLado: (id: number) => Promise<unknown>;
    criarPar: (corpo: CorpoDoPar) => Promise<ChaveCadastrada>;
    mudarPar: (id: number, corpo: Partial<CorpoDoPar>) => Promise<ChaveCadastrada>;
};

export const API_CHAVES: ApiChaves = {
    criarLado: async (corpo) => semEnvelope(await createKey(corpo)),
    mudarLado: async (id, corpo) => semEnvelope(await updateKey(id, corpo)),
    excluirLado: deleteKey,
    criarPar: async (corpo) => semEnvelope(await createKeysPair(corpo)),
    mudarPar: async (id, corpo) => semEnvelope(await updateKeysPair(id, corpo)),
};

/** Do que se quer gravar, só o que é diferente do gravado. Vazio e nulo são o mesmo. */
const diferente = <C extends object>(novo: C, antes: object | null | undefined): Partial<C> =>
    Object.fromEntries(Object.entries(novo).filter(([campo, valor]) => JSON.stringify(valor || null) !== JSON.stringify(antes?.[campo as never] || null))) as Partial<C>;
const temAlgo = (corpo: object) => Object.keys(corpo).length > 0;

const corpoDe = ({ subtipo, colunas }: LadoChave) => ({ base_subtipo: subtipo, columns: colunas });

/** Os lados em que salvar mudaria a chave que já existe. */
export const ladosQueMudam = (r: RascunhoChave, gravada: ChaveCadastrada): Lado[] =>
    LADOS.filter((l) => r[l]?.chaveId != null && temAlgo(diferente(corpoDe(r[l]!), gravada[CAMPO_DO_LADO[l]])));

/** Os nomes dos pares que dividem uma chave de lado com este. */
export const outrosPares = (par: KeysPair, pares: KeysPair[], lados: Lado[] = LADOS): string[] => paresQueDividem(par, pares, lados).map((outro) => nomeDaRegra(outro, oTipo("chaves")));

export const paresQueDividem = <P extends KeysPair>(par: KeysPair, pares: P[], lados: Lado[] = LADOS): P[] =>
    pares.filter((outro) => outro.id !== par.id && lados.some((l) => par[`${CAMPO_DO_LADO[l]}_id`] != null && outro[`${CAMPO_DO_LADO[l]}_id`] === par[`${CAMPO_DO_LADO[l]}_id`]));

/**
 * Grava a chave: a contábil, a fiscal e o par, nesta ordem, e só o que mudou. `parId` nulo cria o par, ou muda só a
 * avulsa, se um lado continua faltando. `gravada`: como ela está no banco. Devolve como ficou, sem reler: uma leitura
 * que falhasse depois de tudo salvo pareceria uma recusa.
 *
 * São vários pedidos, e um deles pode falhar. O que foi criado é apagado; o que foi mudado fica, e o erro diz o quê.
 */
export async function salvarChave(parId: number | null, r: RascunhoChave, api: ApiChaves, gravada?: ChaveCadastrada): Promise<ChaveCadastrada> {
    const lados: Record<Lado, ChaveDoLado | null> = { a: gravada?.contabil_key ?? null, b: gravada?.fiscal_key ?? null };
    const dados = { nome: r.nome, descricao: r.descricao };
    const soUmLado = parId == null && !(r.a && r.b);

    const criados: Lado[] = [];
    const passos = LADOS.flatMap((l) => {
        const novo = r[l];
        if (!novo) return [];
        const antes = lados[l];
        const oQue = `o lado ${NOME_DO_LADO[l]}`;
        if (novo.chaveId == null) {
            // Do outro tipo, mas ninguém mexeu: o par continua valendo com ela.
            if (parId != null && antes && !temAlgo(diferente(corpoDe(novo), antes))) return [];
            const criar = async () => {
                lados[l] = await api.criarLado({ ...dados, descricao: soUmLado ? r.descricao : null, base_tipo: TIPO_DO_LADO[l], ...corpoDe(novo) });
                criados.push(l);
            };
            return [{ oQue, fazer: criar, desfaz: true }];
        }
        // A avulsa sem tipo, de uma versão antiga, não entraria no par.
        const tipo = antes && !ladoCerto(antes, l) && { base_tipo: TIPO_DO_LADO[l] };
        const corpo = diferente({ ...(soUmLado && dados), ...tipo, ...corpoDe(novo) }, antes);
        const mudar = async () => {
            lados[l] = await api.mudarLado(novo.chaveId!, corpo);
        };
        return temAlgo(corpo) ? [{ oQue, fazer: mudar, desfaz: false }] : [];
    });

    const antes = { ...lados };
    let feitos = 0;
    let par = gravada;
    const doPar = diferente(dados, gravada);
    try {
        for (const { fazer } of passos) {
            await fazer();
            feitos++;
        }
        if (soUmLado) return avulsa((lados.a ?? lados.b)!);
        const novosIds = Object.fromEntries(criados.map((l) => [`${CAMPO_DO_LADO[l]}_id`, lados[l]!.id]));
        if (parId == null) par = await api.criarPar({ ...dados, contabil_key_id: lados.a!.id, fiscal_key_id: lados.b!.id });
        else if (temAlgo({ ...doPar, ...novosIds })) par = await api.mudarPar(parId, { ...doPar, ...novosIds });
        return montada({ ...par!, contabil_key: lados.a, fiscal_key: lados.b });
    } catch (erro) {
        const sobraram: Lado[] = [];
        for (const l of criados.reverse()) {
            try {
                await api.excluirLado(lados[l]!.id);
            } catch {
                sobraram.push(l);
            }
            lados[l] = antes[l];
        }
        const mudados = passos.slice(0, feitos).filter((p) => !p.desfaz);
        if (mudados.length === 0 && sobraram.length === 0) throw erro;

        const faltam = [
            ...passos.filter((p) => !mudados.includes(p)).map((p) => p.oQue),
            ...(parId != null && "nome" in doPar ? ["o nome"] : []),
            ...(parId != null && "descricao" in doPar ? ["a descrição"] : []),
        ];
        const oQueHouve =
            mudados.length === 0
                ? "Não foi possível salvar"
                : `${mudados.length === 2 ? "Os dois lados já foram salvos" : `O${mudados[0].oQue.slice(1)} já foi salvo`}. Falta salvar ${emLista(faltam)}`;
        const sobra = sobraram.sort().map((l) => `O lado ${NOME_DO_LADO[l]} ficou na lista como uma chave sem o outro lado. Abra essa chave para completar ou excluir.`);
        throw new SalvaEmParte([explicarFalha(oQueHouve, erro), ...sobra].join(" "), mudados.length > 0 ? montada({ ...gravada!, contabil_key: lados.a, fiscal_key: lados.b }) : undefined);
    }
}
