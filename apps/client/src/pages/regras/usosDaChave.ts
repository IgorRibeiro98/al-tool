import { LADOS, NOME_DO_LADO, type Lado } from "@/lib/bases";
import { emLista } from "@/lib/periodo";
import { CAMPO_DO_LADO, ehAvulsa, type ChaveCadastrada, type Uso } from "./chavesCadastradas";
import type { ChaveGravada } from "./chavesDaRegra";
import { ladosQueMudam, paresQueDividem, type RascunhoChave } from "./salvarChave";
import { algunsNomes, quantosUsam } from "./textos";
import { oTipo, type Gravada } from "./tipos";
import { nomeDaRegra } from "./useRegras";

export type RegraQueCita = Gravada & { keys?: ChaveGravada[] };

const nomeDaChave = (chave: Gravada) => nomeDaRegra(chave, oTipo("chaves"));

/** Quem depende de uma chave. `sozinho`: as regras antigas que citam só a chave de um lado, sem par. */
export function usosDaChave(chave: ChaveCadastrada, todas: ChaveCadastrada[], regras: RegraQueCita[]) {
    const citam = (l: Lado): Uso[] => {
        const id = chave[CAMPO_DO_LADO[l]]?.id;
        const cita = (k: ChaveGravada) => !k.keys_pair_id && k[`${CAMPO_DO_LADO[l]}_id`] === id;
        return id == null ? [] : regras.filter((r) => r.keys?.some(cita)).map((r) => ({ tipo: "conciliacao", id: r.id, nome: nomeDaRegra(r) }));
    };
    const sozinho = { a: citam("a"), b: citam("b") };
    const pares = todas.filter((c) => !ehAvulsa(c));
    const divide = (l: Lado) => (ehAvulsa(chave) ? [] : paresQueDividem(chave, pares, [l]));
    // A avulsa não tem par: quem a usa só pode citá-la sozinha.
    return { usos: ehAvulsa(chave) ? [...sozinho.a, ...sozinho.b] : (chave.usos ?? []), sozinho, divide: { a: divide("a"), b: divide("b") } };
}

export type UsosDaChave = ReturnType<typeof usosDaChave>;

/** Na pergunta de excluir: os dois lados vão junto, menos o que mais alguém usa. */
export function aoExcluirChave(chave: ChaveCadastrada, { divide, sozinho }: UsosDaChave): string {
    if (ehAvulsa(chave)) return "Nenhuma regra usa esta chave. Conciliações já feitas não mudam.";
    const ficam = LADOS.flatMap((l) => {
        const porque = [
            divide[l].length > 0 && `também é de ${algunsNomes(divide[l].map(nomeDaChave))}`,
            sozinho[l].length > 0 && `${sozinho[l].length === 1 ? "a regra" : "as regras"} ${algunsNomes(sozinho[l].map((r) => r.nome))} o ${sozinho[l].length === 1 ? "usa" : "usam"}`,
        ].filter(Boolean) as string[];
        return porque.length > 0 ? [{ l, frase: `O lado ${NOME_DO_LADO[l]} fica, porque ${emLista(porque)}.` }] : [];
    });
    const vao = LADOS.filter((l) => chave[CAMPO_DO_LADO[l]] && !ficam.some((f) => f.l === l));
    return [
        sozinho.a.length + sozinho.b.length === 0 && "Nenhuma regra e nenhuma atribuição usam esta chave.",
        ...ficam.map((f) => f.frase),
        vao.length > 0 && `As colunas ${vao.length === 2 ? "dos dois lados" : `do lado ${NOME_DO_LADO[vao[0]]}`} vão junto.`,
        "Conciliações já feitas não mudam.",
    ]
        .filter(Boolean)
        .join(" ");
}

type Colunas = Record<Lado, string[]>;
type Titulo = (lado: Lado, coluna: string) => string;

const quantas = (n: number) => `${n} ${n === 1 ? "coluna" : "colunas"}`;
/** Cada coluna contábil com a fiscal do mesmo lugar: é assim que o motor as junta. */
const comparacoes = ({ a, b }: Colunas) => a.slice(0, b.length).map((coluna, i) => ({ a: coluna, b: b[i], chave: JSON.stringify([coluna, b[i]]) }));

/** O que muda numa chave que divide um lado com esta. Vazio: compara o mesmo que antes. */
function efeito(antes: Colunas, depois: Colunas, titulo: Titulo): string {
    if (!depois.a.length || !depois.b.length) return "";
    if (depois.a.length !== depois.b.length) return `fica com ${quantas(depois.a.length)} na contábil e ${depois.b.length} na fiscal, e quase nunca vai casar`;
    const so = (estas: Colunas, sem: Colunas) => comparacoes(estas).filter((x) => !comparacoes(sem).some((y) => y.chave === x.chave));
    const dizer = (quais: ReturnType<typeof comparacoes>) => algunsNomes(quais.map((x) => `${titulo("a", x.a)} com ${titulo("b", x.b)}`));
    const [novas, perdidas] = [so(depois, antes), so(antes, depois)];
    return novas.length > 0 ? `passa a comparar ${dizer(novas)}` : perdidas.length > 0 ? `deixa de comparar ${dizer(perdidas)}` : "";
}

const mesmas = (x: Colunas, y: Colunas) => JSON.stringify([x.a, x.b]) === JSON.stringify([y.a, y.b]);

/** Salvar mudaria um lado que é também de outras chaves, ou que uma regra cita sozinho: a pergunta. Nulo: só esta muda. */
export function quemMaisMuda(r: RascunhoChave, chave: ChaveCadastrada, todas: ChaveCadastrada[], regras: RegraQueCita[], titulo: Titulo) {
    const { usos, divide, sozinho } = usosDaChave(chave, todas, regras);
    const lados = ladosQueMudam(r, chave).filter((l) => divide[l].length + sozinho[l].length > 0);
    if (lados.length === 0) return null;

    // As colunas novas valem para quem cita a mesma chave de lado; o outro lado de cada um fica como está.
    const cadastradas = new Map(todas.flatMap((c) => LADOS.map((l) => c[CAMPO_DO_LADO[l]])).map((k) => [k?.id, k?.columns]));
    const oQueMuda = (outra: Pick<ChaveCadastrada, "contabil_key_id" | "fiscal_key_id">) => {
        const colunas = (novas: boolean) => {
            const de = (l: Lado) => {
                const id = outra[`${CAMPO_DO_LADO[l]}_id`];
                return (novas && id != null && lados.includes(l) && id === chave[CAMPO_DO_LADO[l]]!.id ? r[l]!.colunas : cadastradas.get(id ?? undefined)) ?? [];
            };
            return { a: de("a"), b: de("b") };
        };
        const depois = colunas(true);
        const dito = efeito(colunas(false), depois, titulo);
        // Com os dois lados desta, ela vira a mesma que a pessoa acabou de montar.
        const igualAEsta = !!r.a && !!r.b && mesmas(depois, { a: r.a.colunas, b: r.b.colunas });
        return { dito, quebra: !!dito && !igualAEsta };
    };

    const outras = [...new Set(lados.flatMap((l) => divide[l]))];
    const citadas = [...new Set(lados.flatMap((l) => sozinho[l].map((u) => u.id)))].map((id) => regras.find((x) => x.id === id)!);
    const citaEsta = (k: ChaveGravada) => !k.keys_pair_id && lados.some((l) => k[`${CAMPO_DO_LADO[l]}_id`] === chave[CAMPO_DO_LADO[l]]!.id);
    const quem = [
        ...outras.map((outra) => ({ nome: nomeDaChave(outra), ...oQueMuda(outra) })),
        ...citadas.map((regra) => {
            // Cada chave da regra muda do seu jeito: juntas numa frase só, uma desmentiria a outra.
            const cada = regra.keys!.flatMap((k, i) => (citaEsta(k) ? [{ onde: regra.keys!.length > 1 ? `na ${i + 1}ª chave ` : "", ...oQueMuda(k) }] : []));
            const dito = cada.flatMap((c) => (c.dito ? [c.onde + c.dito] : [])).join("; ");
            return { nome: `a regra ${nomeDaRegra(regra)}`, dito, quebra: cada.some((c) => c.quebra) };
        }),
    ];
    const alcanca = new Map([...usos, ...outras.flatMap((c) => c.usos ?? []), ...lados.flatMap((l) => sozinho[l])].map((u) => [`${u.tipo} ${u.id}`, u]));
    return {
        titulo: `Mudar também ${algunsNomes(quem.map((q) => q.nome))}?`,
        lados,
        onde: lados.length === 2 ? "nos dois lados" : `no lado ${NOME_DO_LADO[lados[0]]}`,
        quem,
        quebra: quem.some((q) => q.quebra),
        alcance: alcanca.size > 0 ? quantosUsam([...alcanca.values()]) : null,
    };
}
