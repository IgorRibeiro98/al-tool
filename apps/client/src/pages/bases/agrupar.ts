import { LADOS, nomeDaBase, periodoDaBase, porNome, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { contem } from "@/lib/texto";

export type Periodo = {
    chave: string;
    rotulo: string;
    /** É mês e ano, e não um texto livre. */
    mes: boolean;
    a: Base[];
    b: Base[];
    /** O lado de um mês que não tem base nenhuma. Se foi o filtro que as escondeu, não falta nada. */
    falta: Lado | null;
};

const SEM_PERIODO = "Sem período";

/** O que é mês e ano quem diz é a API, em `periodoChave`; o resto se junta pelo texto. */
function chaveDe(base: Base): string {
    if (base.periodoChave) return base.periodoChave;
    const texto = base.periodo?.trim().toLocaleLowerCase("pt-BR");
    return texto ? `texto ${texto}` : "";
}

const ordem = (p: Periodo) => (p.mes ? 0 : p.chave ? 1 : 2);

/** Uma linha por período: os meses, do mais novo ao mais antigo; os textos livres; por fim, as bases sem período. */
export function agruparPorPeriodo(bases: Base[], filtro: string): Periodo[] {
    const porChave = new Map<string, Base[]>();
    for (const base of bases) {
        const chave = chaveDe(base);
        const doPeriodo = porChave.get(chave);
        if (doPeriodo) doPeriodo.push(base);
        else porChave.set(chave, [base]);
    }
    return [...porChave]
        .map(([chave, todas]): Periodo => {
            const mes = !!todas[0].periodoChave;
            const doLado = (lado: Lado) => todas.filter((b) => b.tipo === TIPO_DO_LADO[lado]);
            const visiveis = (lado: Lado) =>
                doLado(lado)
                    .filter((b) => contem(nomeDaBase(b), filtro))
                    .sort((x, y) => porNome(x, y) || y.id - x.id);
            return {
                chave,
                rotulo: periodoDaBase(todas[0]) ?? SEM_PERIODO,
                mes,
                a: visiveis("a"),
                b: visiveis("b"),
                falta: (mes && LADOS.find((lado) => doLado(lado).length === 0)) || null,
            };
        })
        .filter((p) => p.a.length + p.b.length > 0)
        .sort(
            (x, y) =>
                ordem(x) - ordem(y) ||
                (x.mes ? y.chave.localeCompare(x.chave) : x.rotulo.localeCompare(y.rotulo, "pt-BR", { numeric: true })),
        );
}
