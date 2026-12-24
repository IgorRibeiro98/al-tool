import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CarregandoPagina } from "@/components/Layout";
import { basesQueryKey, useBaseColumnsQuery } from "@/hooks/useBases";
import { mensagemDoErro, retry } from "@/hooks/useNotas";
import { ladoDaBase } from "@/lib/bases";
import { fetchBasePreview } from "@/services/baseService";
import { Falha } from "../resultado/SemResultado";
import { ListaDeColunas } from "./ListaDeColunas";
import { colunasNaTela, elementoDa, quantasAVista } from "./planilha";
import { TabelaDaBase } from "./TabelaDaBase";
import { useColunaDeValor } from "./useColunaDeValor";
import { useCopias } from "./useCopias";
import { useDinheiro } from "./useDinheiro";

/** As colunas de um lado, as primeiras linhas do outro, e em cada coluna o que se pode fazer com ela. */
export function PlanilhaBase({ base }: { base: Base }) {
    const colunas = useBaseColumnsQuery(base.id);
    const previa = useQuery<BasePreview>({
        queryKey: [...basesQueryKey, base.id, "preview"],
        queryFn: async () => (await fetchBasePreview(base.id)).data,
        retry,
    });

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
    const comoDinheiro = (colunas.data ?? []).filter(dinheiroEm).map((c) => c.sqlite_name).join("\n");
    const naTela = useMemo(() => {
        if (!colunas.data || !previa.data) return undefined;
        const marcadas = new Set(comoDinheiro.split("\n"));
        return colunasNaTela(colunas.data, previa.data, (c) => marcadas.has(c.sqlite_name));
    }, [colunas.data, previa.data, comoDinheiro]);

    const chegou = !!pronta.coluna && !!naTela?.some((c) => c.nome === pronta.coluna);
    useEffect(() => {
        if (!chegou) return;
        mostrar(pronta.coluna);
        elementoDa(raiz.current, "li", pronta.coluna)?.scrollIntoView({ block: "nearest" });
    }, [chegou, pronta, mostrar]);

    if (!naTela) {
        const erro = colunas.error ?? previa.error;
        if (!erro) return <CarregandoPagina />;
        return (
            <div className="border-t px-5 pt-4">
                <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível abrir a planilha</h2>
                <Falha
                    mensagem={mensagemDoErro(erro)}
                    aoTentar={() => {
                        for (const consulta of [colunas, previa]) if (consulta.isError) void consulta.refetch();
                    }}
                />
            </div>
        );
    }

    const recados = [...valor.recados, ...copias.recados, ...dinheiro.recados];
    const comuns = { colunas: naTela, recados, colunaDeValor: base.coluna_valor };
    return (
        <>
            <div ref={raiz} className="grid min-h-0 flex-1 grid-cols-[232px_minmax(0,1fr)] border-t">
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
                {quantasAVista(previa.data!.rows.length, base.rowCount)}
            </footer>
            <p role="status" className="sr-only">
                {chegou && pronta.frase}
            </p>
        </>
    );
}
