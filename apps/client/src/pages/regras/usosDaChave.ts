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

/** Salvar mudaria um lado que é também de outras chaves, ou que uma regra cita sozinho: a pergunta. Nulo: só esta muda. */
export function quemMaisMuda(r: RascunhoChave, chave: ChaveCadastrada, { usos, divide, sozinho }: UsosDaChave) {
    if (ehAvulsa(chave)) return null;
    const lados = ladosQueMudam(r, chave).filter((l) => divide[l].length + sozinho[l].length > 0);
    if (lados.length === 0) return null;
    const outras = [...new Set(lados.flatMap((l) => divide[l]))];
    const regras = lados.flatMap((l) => sozinho[l]);
    const alcanca = new Map([...usos, ...outras.flatMap((c) => c.usos ?? []), ...regras].map((u) => [`${u.tipo} ${u.id}`, u]));
    const nomes = [...outras.map(nomeDaChave), ...new Set(regras.map((u) => `a regra ${u.nome}`))];
    return {
        titulo: `Mudar também ${algunsNomes(nomes)}?`,
        onde: lados.length === 2 ? "nos dois lados" : `no lado ${NOME_DO_LADO[lados[0]]}`,
        nomes,
        alcance: alcanca.size > 0 ? quantosUsam([...alcanca.values()]) : null,
    };
}
