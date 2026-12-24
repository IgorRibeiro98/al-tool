import { explicarFalha, naoExiste } from "@/hooks/useNotas";
import { LADOS, NOME_DO_LADO, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { semEnvelope } from "@/lib/envelope";
import { emLista } from "@/lib/periodo";
import { createKeysPair, updateKeysPair } from "@/services/keysPairsService";
import { createKey, deleteKey, updateKey } from "@/services/keysService";
import { avulsa, CAMPO_DO_LADO, ladoCerto, lerListas, montada, soltas, type ChaveCadastrada, type ChaveDoLado, type Listas } from "./chavesCadastradas";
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
    /** O que está no banco agora, para saber de um pedido que ficou sem resposta. */
    ler: () => Promise<Listas>;
};

export const API_CHAVES: ApiChaves = {
    criarLado: async (corpo) => semEnvelope(await createKey(corpo)),
    mudarLado: async (id, corpo) => semEnvelope(await updateKey(id, corpo)),
    excluirLado: deleteKey,
    criarPar: async (corpo) => semEnvelope(await createKeysPair(corpo)),
    mudarPar: async (id, corpo) => semEnvelope(await updateKeysPair(id, corpo)),
    ler: lerListas,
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

const semResposta = (erro: unknown) => !(erro as { response?: unknown }).response;
const emUso = (erro: unknown) => (erro as { response?: { status?: number } }).response?.status === 409;
/** Agora, como o app grava: em UTC, até o segundo. */
const agora = () => new Date().toISOString().slice(0, 19).replace("T", " ");

/**
 * Grava a chave: a contábil, a fiscal e o par, nesta ordem, e só o que mudou. `parId` nulo cria o par, ou muda só a
 * avulsa, se um lado continua faltando. `gravada`: como ela está no banco. Devolve como ficou, sem reler: uma leitura
 * que falhasse depois de tudo salvo pareceria uma recusa.
 *
 * São vários pedidos, e um deles pode falhar. O que foi criado é apagado; o que foi mudado fica, e o erro diz o quê.
 * Um pedido pode também dar certo e a resposta se perder: aí o banco diz se deu, e tentar de novo não cria outra.
 */
export async function salvarChave(parId: number | null, r: RascunhoChave, api: ApiChaves, gravada?: ChaveCadastrada): Promise<ChaveCadastrada> {
    const lados: Record<Lado, ChaveDoLado | null> = { a: gravada?.contabil_key ?? null, b: gravada?.fiscal_key ?? null };
    const dados = { nome: r.nome, descricao: r.descricao };
    const soUmLado = parId == null && !(r.a && r.b);

    /** `achar`: nas listas de agora, o que este pedido teria deixado. `duvida`: o que dizer se não der para saber. */
    let talvez = "";
    /** O que só se achou na lista. Pode ser de outra janela: serve para seguir, mas não para apagar. */
    const reconhecidos = new Set<unknown>();
    const pedir = async <T>(pedido: () => Promise<T>, achar: (listas: Listas) => T[], duvida = ""): Promise<T> => {
        try {
            return await pedido();
        } catch (erro) {
            if (!semResposta(erro)) throw erro;
            const listas = await api.ler().catch(() => null);
            const achados = listas ? achar(listas) : [];
            if (achados.length === 1) {
                reconhecidos.add(achados[0]);
                return achados[0];
            }
            // Não estar na lista não basta: sem resposta, o app ainda pode estar gravando.
            talvez = duvida;
            throw erro;
        }
    };

    const criados: Lado[] = [];
    const passos = LADOS.flatMap((l) => {
        const novo = r[l];
        if (!novo) return [];
        const antes = lados[l];
        const oQue = `o lado ${NOME_DO_LADO[l]}`;
        if (novo.chaveId == null) {
            // Do outro tipo, mas ninguém mexeu: o par continua valendo com ela.
            if (parId != null && antes && !temAlgo(diferente(corpoDe(novo), antes))) return [];
            const fazer = async () => {
                const corpo = { ...dados, descricao: soUmLado ? r.descricao : null, base_tipo: TIPO_DO_LADO[l], ...corpoDe(novo) };
                const inicio = agora();
                const esta = (k: ChaveDoLado) => (k.created_at ?? "") >= inicio && !temAlgo(diferente(corpo, k));
                lados[l] = await pedir(
                    () => api.criarLado(corpo),
                    (listas) => soltas(listas).filter(esta),
                    `O${oQue.slice(1)} pode ter sido criado mesmo assim. Confira na lista antes de tentar de novo.`,
                );
                criados.push(l);
            };
            return [{ oQue, fazer, desfaz: true }];
        }
        // A avulsa sem tipo, de uma versão antiga, não entraria no par.
        const tipo = antes && !ladoCerto(antes, l) && { base_tipo: TIPO_DO_LADO[l] };
        const corpo = diferente({ ...(soUmLado && dados), ...tipo, ...corpoDe(novo) }, antes);
        const id = novo.chaveId;
        const fazer = async () => {
            lados[l] = await pedir(
                () => api.mudarLado(id, corpo),
                ({ chaves }) => chaves.filter((k) => k.id === id && !temAlgo(diferente(corpo, k))),
            );
        };
        return temAlgo(corpo) ? [{ oQue, fazer, desfaz: false }] : [];
    });

    const antes = { ...lados };
    let feitos = 0;
    const doPar = diferente(dados, gravada);
    /** O que o par passa a ser, quando os lados já estão prontos. */
    const mudancas = () => ({ ...doPar, ...Object.fromEntries(criados.map((l) => [`${CAMPO_DO_LADO[l]}_id`, lados[l]!.id])) });
    // Os lados criados agora são só deste par: quem os tem é ele.
    const oPar = ({ pares }: Listas) =>
        pares.filter((p) =>
            parId == null ? p.contabil_key_id === lados.a!.id && p.fiscal_key_id === lados.b!.id : p.id === parId && !temAlgo(diferente(mudancas(), p)),
        );
    const pronta = (par: ChaveCadastrada) => montada({ ...par, contabil_key: lados.a, fiscal_key: lados.b });
    try {
        for (const { fazer } of passos) {
            await fazer();
            feitos++;
        }
        if (soUmLado) return avulsa((lados.a ?? lados.b)!);
        if (parId == null) return pronta(await pedir(() => api.criarPar({ ...dados, contabil_key_id: lados.a!.id, fiscal_key_id: lados.b!.id }), oPar));
        return pronta(temAlgo(mudancas()) ? await pedir(() => api.mudarPar(parId, mudancas()), oPar) : gravada!);
    } catch (erro) {
        const noPar = feitos === passos.length;
        const sobraram: Lado[] = [];
        const semSaber = criados.filter((l) => reconhecidos.has(lados[l]));
        const doParTalvez = `${parId == null ? "A chave pode ter sido criada" : "A mudança pode ter sido gravada"} mesmo assim. Confira na lista antes de tentar de novo.`;
        // Apagar um lado prova que o par não existe. Sem nenhum para apagar, não há como saber.
        if (noPar && semResposta(erro) && semSaber.length === criados.length && (parId == null || criados.length > 0)) talvez = doParTalvez;
        for (const l of criados.filter((lado) => !semSaber.includes(lado)).reverse()) {
            try {
                await api.excluirLado(lados[l]!.id);
            } catch (recusa) {
                if (noPar && emUso(recusa)) {
                    // Só este par pode usá-la: ele foi gravado, e a resposta é que não chegou.
                    const [par] = await api.ler().then(oPar, () => []);
                    if (par) return pronta(par);
                }
                if (noPar && (emUso(recusa) || semResposta(erro))) {
                    talvez = doParTalvez;
                }
                sobraram.push(l);
            }
        }
        for (const l of criados) lados[l] = antes[l];

        const mudados = passos.slice(0, feitos).filter((p) => !p.desfaz);
        // Um lado que não existe mais não é a chave que não existe mais.
        const semOLado = !noPar && !soUmLado && naoExiste(erro);
        if (mudados.length === 0 && sobraram.length + semSaber.length === 0 && !talvez && !semOLado) throw erro;

        const faltam = [
            ...passos.filter((p) => !mudados.includes(p)).map((p) => p.oQue),
            ...(parId != null && "nome" in doPar ? ["o nome"] : []),
            ...(parId != null && "descricao" in doPar ? ["a descrição"] : []),
        ];
        const oQueHouve =
            mudados.length === 0
                ? "Não foi possível salvar"
                : `${mudados.length === 2 ? "Os dois lados já foram salvos" : `O${mudados[0].oQue.slice(1)} já foi salvo`}. Falta salvar ${emLista(faltam)}`;
        const motivo = naoExiste(erro)
            ? `${oQueHouve}, porque ${noPar ? "a chave foi excluída" : `${passos[feitos].oQue} foi excluído`} em outra janela.`
            : explicarFalha(oQueHouve, erro);
        const sobra = LADOS.flatMap((l) => {
            if (sobraram.includes(l)) return [`O lado ${NOME_DO_LADO[l]} ficou na lista como uma chave sem o outro lado. Abra essa chave para completar ou excluir.`];
            return semSaber.includes(l) ? [`O lado ${NOME_DO_LADO[l]} pode ter ficado na lista como uma chave sem o outro lado. Se ficou, abra essa chave para completar ou excluir.`] : [];
        });
        // Se o par pode existir, os lados podem ser dele, e não sobras.
        const resto = talvez === doParTalvez ? [talvez] : [...(talvez ? [talvez] : []), ...sobra];
        throw new SalvaEmParte([motivo, ...resto].join(" "), mudados.length > 0 ? pronta(gravada!) : undefined);
    }
}
