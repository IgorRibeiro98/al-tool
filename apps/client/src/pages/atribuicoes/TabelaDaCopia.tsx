import { memo, useMemo } from "react";
import { inteiro } from "@/lib/formato";
import { NOME_DO_LADO, outroLado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import type { AtribuicaoRun, ResultadoDaAtribuicao } from "@/services/atribuicaoService";
import { celulasDe } from "../bases/planilha";
import { PODE_SER_ANTIGO } from "../resultado/celulas";
import { ladoDoDestino, nomeDaChave } from "./textos";

/** Daqui em diante o texto pode não caber na célula, e o `title` mostra o resto. */
const CABE = 40;

/** Cada coluna pronta para a tela: as copiadas, as chaves e, por fim, de que linhas é. */
function colunasDe(run: AtribuicaoRun, { colunas, data, monetarias, numeros }: ResultadoDaAtribuicao) {
    const destino = ladoDoDestino(run);
    const chaves = run.keys ?? [];
    const daChave = colunas.filter((c) => c.tipo === "chave");
    const [naBase, naOrigem] = colunas.filter((c) => c.tipo === "linha");
    return colunas.map((c) => {
        const brutas = data.map((linha) => linha[c.nome]);
        const textos = brutas.map((x) => (x == null ? "" : String(x)));
        if (c.tipo === "copiada") return { nome: c.nome, titulo: c.titulo, ...celulasDe(textos, numeros[c.nome], monetarias.includes(c.nome)) };
        if (c.tipo === "chave") {
            const lugar = daChave.indexOf(c);
            return { nome: c.nome, titulo: chaves[lugar] ? `Chave ${chaves[lugar].nome || `${lugar + 1}`}` : c.titulo, aDireita: false, celulas: textos };
        }
        if (c === naBase || c === naOrigem) {
            const lado = destino && (c === naBase ? destino : outroLado(destino));
            // O banco conta da zero.
            return { nome: c.nome, titulo: lado ? `Linha na ${NOME_DO_LADO[lado]}` : c.titulo, aDireita: true, celulas: brutas.map((n) => (n == null ? "" : inteiro(Number(n) + 1))) };
        }
        const casou = (interno: string) => {
            const lugar = chaves.findIndex((k, i) => (k.key_identifier || `CHAVE_${i + 1}`) === interno);
            return lugar < 0 ? "Chave excluída" : nomeDaChave(chaves[lugar], lugar);
        };
        return { nome: c.nome, titulo: c.titulo, aDireita: false, celulas: textos.map(casou) };
    });
}

type TabelaDaCopiaProps = { run: AtribuicaoRun; resultado: ResultadoDaAtribuicao; antiga: boolean };

/** Uma linha para cada uma do destino que achou par. O cabeçalho fica, e ela rola para os dois lados na própria moldura. */
export const TabelaDaCopia = memo(function TabelaDaCopia({ run, resultado, antiga }: TabelaDaCopiaProps) {
    const colunas = useMemo(() => colunasDe(run, resultado), [run, resultado]);
    return (
        <div
            role="region"
            aria-label="Resultado"
            tabIndex={0} // para rolar com as setas
            className="relative min-h-0 min-w-0 flex-1 overflow-auto -outline-offset-2 [scrollbar-color:hsl(var(--linha))_transparent] [scrollbar-width:thin]"
        >
            <table aria-label="Resultado" aria-busy={antiga} data-antigo={antiga || undefined} className={cn("w-max min-w-full border-separate border-spacing-0", PODE_SER_ANTIGO)}>
                <thead>
                    <tr>
                        {colunas.map((c) => (
                            <th
                                key={c.nome}
                                scope="col"
                                title={c.titulo.length > CABE ? c.titulo : undefined}
                                className={cn(
                                    "sticky top-0 z-10 h-9 max-w-[22.5rem] truncate border-b-2 border-foreground bg-background px-3 text-left font-semibold",
                                    c.aDireita && "text-right",
                                )}
                            >
                                {c.titulo}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {resultado.data.map((_, linha) => (
                        <tr key={linha}>
                            {colunas.map(({ nome, celulas, aDireita }) => (
                                <td
                                    key={nome}
                                    className={cn("h-8 max-w-[22.5rem] truncate border-b px-3", aDireita && "text-right")}
                                    title={celulas[linha].length > CABE ? celulas[linha] : undefined}
                                >
                                    {celulas[linha]}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
});
