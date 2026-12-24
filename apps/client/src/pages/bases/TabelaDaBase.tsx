import { memo, useId, useMemo, type RefObject } from "react";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { useUmaParada } from "@/hooks/useUmaParada";
import type { Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { MenuColuna, type AcoesDaColuna } from "./MenuColuna";
import type { ColunaNaTela } from "./planilha";
import type { Recado } from "./usePedidos";

/** Daqui em diante o texto pode não caber na célula, e o `title` mostra o resto. */
const CABE = 40;

type TabelaDaBaseProps = {
    colunas: ColunaNaTela[];
    recados: Recado[];
    colunaDeValor: string | null | undefined;
    lado: Lado;
    acoes: AcoesDaColuna;
    refTabela: RefObject<HTMLDivElement>;
};

/** A planilha: o cabeçalho fica, e ela rola para os dois lados dentro da própria moldura. */
export function TabelaDaBase({ colunas, recados, colunaDeValor, lado, acoes, refTabela }: TabelaDaBaseProps) {
    const id = useId();
    const { parada, fila } = useUmaParada(colunas.map((c) => c.nome), ["ArrowLeft", "ArrowRight"]);
    return (
        <div
            ref={refTabela}
            role="region"
            aria-label="Planilha"
            tabIndex={0} // para rolar com as setas
            className="relative min-w-0 overflow-auto -outline-offset-2 [scrollbar-color:hsl(var(--linha))_transparent] [scrollbar-width:thin]"
        >
            <table aria-label="Planilha" className="w-max min-w-full border-separate border-spacing-0">
                <thead>
                    <tr {...fila}>
                        {colunas.map((c) => {
                            const dela = recados.filter((r) => r.coluna === c.nome);
                            const texto = dela.map((r) => r.texto).join(" ");
                            const ehValor = c.nome === colunaDeValor;
                            const idDoRecado = `${id}-${c.nome}`;
                            return (
                                <th
                                    key={c.nome}
                                    scope="col"
                                    data-coluna={c.nome}
                                    aria-label={c.titulo}
                                    // `h-px`: sem uma altura declarada, o botão não consegue ocupar a célula inteira.
                                    className="sticky top-0 z-10 h-px border-b-2 border-foreground bg-background p-0"
                                >
                                    <div className={cn("relative flex h-full items-stretch", ehValor && "bg-primary/10")}>
                                        <MenuColuna
                                            coluna={c}
                                            lado={lado}
                                            ehValor={ehValor}
                                            acoes={acoes}
                                            parada={parada(c.nome)}
                                            descritaPor={texto ? idDoRecado : undefined}
                                            falhou={dela.some((r) => r.tipo === "falha")}
                                            className={ehValor ? "hover:bg-primary/20 data-[state=open]:bg-primary/20" : undefined}
                                        />
                                        {dela.some((r) => r.tipo === "andamento") && (
                                            <div className="pointer-events-none absolute inset-x-3 bottom-0">
                                                <BarraEmCurso />
                                            </div>
                                        )}
                                        {texto && (
                                            <span id={idDoRecado} hidden>
                                                {texto}
                                            </span>
                                        )}
                                    </div>
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <Linhas colunas={colunas} colunaDeValor={colunaDeValor} />
            </table>
        </div>
    );
}

/** À parte e guardadas: com 200 colunas são 10.000 células, e abrir um menu não muda nenhuma. */
const Linhas = memo(function Linhas({ colunas, colunaDeValor }: Pick<TabelaDaBaseProps, "colunas" | "colunaDeValor">) {
    const classes = useMemo(
        () =>
            colunas.map((c) =>
                cn(
                    "h-[30px] max-w-[360px] truncate border-b px-3",
                    c.aDireita && "text-right",
                    c.nome === colunaDeValor && "bg-primary/10",
                ),
            ),
        [colunas, colunaDeValor],
    );
    return (
        <tbody>
            {(colunas[0]?.celulas ?? []).map((_, linha) => (
                <tr key={linha}>
                    {colunas.map(({ nome, celulas }, i) => (
                        <td key={nome} className={classes[i]} title={celulas[linha].length > CABE ? celulas[linha] : undefined}>
                            {celulas[linha]}
                        </td>
                    ))}
                </tr>
            ))}
        </tbody>
    );
});
