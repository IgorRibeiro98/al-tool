import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ladoDaBase } from "@/lib/bases";
import { ListaDeColunas } from "./ListaDeColunas";
import { colunasNaTela, elementoDa, quantasAVista } from "./planilha";
import { TabelaDaBase } from "./TabelaDaBase";
import { useColunaDeValor } from "./useColunaDeValor";
import { useCopias } from "./useCopias";
import { useDinheiro } from "./useDinheiro";

/** As colunas de um lado, as primeiras linhas do outro, e em cada coluna o que se pode fazer com ela. */
export function PlanilhaBase({ base, planilha }: { base: Base; planilha: BasePreview }) {
    const raiz = useRef<HTMLDivElement>(null);
    const tabela = useRef<HTMLDivElement>(null);
    const mostrar = useCallback((nome: string) => {
        const titulo = elementoDa(tabela.current, "th", nome);
        titulo?.scrollIntoView({ block: "nearest", inline: "center" });
        return titulo;
    }, []);
    const irPara = (nome: string) => mostrar(nome)?.querySelector("button")?.focus({ preventScroll: true });

    // A coluna criada aparece à vista, e o foco continua onde a pessoa está.
    const [pronta, setPronta] = useState({ coluna: "", frase: "" });
    const valor = useColunaDeValor(base);
    const dinheiro = useDinheiro(base.id);
    const copias = useCopias(base, (coluna, frase) => setPronta({ coluna, frase }));

    const { dinheiroEm } = dinheiro;
    const comoDinheiro = planilha.colunas.filter(dinheiroEm).map((c) => c.sqlite_name).join("\n");
    const naTela = useMemo(() => {
        const marcadas = new Set(comoDinheiro.split("\n"));
        return colunasNaTela(planilha, (c) => marcadas.has(c.sqlite_name));
    }, [planilha, comoDinheiro]);

    const chegou = !!pronta.coluna && naTela.some((c) => c.nome === pronta.coluna);
    useEffect(() => {
        if (!chegou) return;
        mostrar(pronta.coluna);
        elementoDa(raiz.current, "li", pronta.coluna)?.scrollIntoView({ block: "nearest" });
    }, [chegou, pronta, mostrar]);

    const recados = [...valor.recados, ...copias.recados, ...dinheiro.recados];
    const comuns = { colunas: naTela, recados, colunaDeValor: base.coluna_valor };
    return (
        <>
            <div ref={raiz} className="grid min-h-0 flex-1 grid-cols-[min(14.5rem,40%)_minmax(0,1fr)] border-t">
                <ListaDeColunas {...comuns} sugestoes={valor.sugestoes} aoIr={irPara} />
                <TabelaDaBase
                    {...comuns}
                    lado={ladoDaBase(base)}
                    refTabela={tabela}
                    acoes={{
                        escolherValor: valor.escolher,
                        trocandoValor: valor.criando,
                        marcarDinheiro: dinheiro.marcar,
                        copiar: copias.copiar,
                        copiando: copias.criando,
                    }}
                />
            </div>
            <footer className="shrink-0 border-t bg-card px-5 py-[7px] text-[13px] leading-5 text-muted-foreground">
                {quantasAVista(planilha.rows.length, base.rowCount)}
            </footer>
            <p role="status" className="sr-only">
                {chegou && pronta.frase}
            </p>
        </>
    );
}
