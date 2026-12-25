import { useColunasDasBases } from "@/hooks/useBases";
import { explicarFalha } from "@/hooks/useNotas";
import type { ColunaComOutroNome } from "@/services/nomesService";
import { opcoesDeColuna } from "../regras/useLadoDaRegra";

/** As colunas da planilha, sem as que o app criou. De mais de uma base, só as que todas têm. */
export function useColunasDaPlanilha(ids: number[]) {
    const consultas = useColunasDasBases(ids);
    const falharam = consultas.filter((q) => q.isError && !q.data);
    if (falharam.length > 0) {
        const mensagem = explicarFalha("Não foi possível carregar as colunas", falharam[0].error);
        return { falha: { mensagem, aoTentar: () => falharam.forEach((q) => void q.refetch()) } };
    }
    const [primeira, ...outras] = consultas.map((q) => q.data);
    if (!primeira || outras.some((colunas) => !colunas)) return {};
    const emTodas = primeira.filter((c) => c.letra && outras.every((colunas) => colunas!.some((o) => o.sqlite_name === c.sqlite_name)));
    // A letra que a coluna tem em todas elas.
    const comLetra = emTodas.filter((c) => outras.every((colunas) => colunas!.some((o) => o.sqlite_name === c.sqlite_name && o.letra === c.letra)));
    return { planilha: opcoesDeColuna(emTodas), letras: new Map(comLetra.map((c) => [c.sqlite_name, c.letra!])) };
}

/** As sugestões primeiro, com os exemplos; depois, o resto da planilha. Da sem título na regra, todas dizem a letra. */
export function opcoesPara({ sugestoes, usar, tituloUsar, semTitulo }: ColunaComOutroNome, todas: ReturnType<typeof opcoesDeColuna> = [], letras?: Map<string, string>) {
    const planilha = todas.map((o) => {
        const letra = semTitulo && letras?.get(o.valor);
        return letra && !o.texto.endsWith(`, coluna ${letra}`) ? { ...o, texto: `${o.texto}, coluna ${letra}` } : o;
    });
    const sugeridas = sugestoes.map((s) => ({
        valor: s.coluna,
        texto: planilha.find((o) => o.valor === s.coluna)?.texto ?? s.titulo,
        detalhe: s.exemplos.length > 0 && <span className="text-[13px]">{s.exemplos.join("; ")}</span>,
    }));
    const outras = planilha.filter((o) => !sugestoes.some((s) => s.coluna === o.valor));
    // As colunas ainda não chegaram, e a reconhecida já tem de aparecer.
    const reconhecida = usar && !planilha.some((o) => o.valor === usar) ? [{ valor: usar, texto: tituloUsar ?? usar }] : [];
    return [...sugeridas, ...reconhecida, ...outras];
}
