import { useQueryClient } from "@tanstack/react-query";
import { Download, Info, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ListaDeAvisos } from "@/components/ListaDeAvisos";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { ELO } from "@/components/razonete/estilo";
import { MenuAcoes, type ItemMenu } from "@/components/razonete/MenuAcoes";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isRunActive, type AtribuicaoRun } from "@/services/atribuicaoService";
import { EstadoDosDados } from "../bases/EstadoDosDados";
import { ExcluirAtribuicao } from "./ExcluirAtribuicao";
import { PainelDaCopia } from "./PainelDaCopia";
import { deOndeParaOnde, fraseDoResultado, ondeGravou, tituloCurtoDe, tituloDe } from "./textos";
import { gerandoXlsx, type useBaixarXlsx } from "./useBaixarXlsx";

type CabecalhoDaCopiaProps = {
    run: AtribuicaoRun;
    /** Há uma tabela para baixar. */
    temResultado: boolean;
    xlsx: ReturnType<typeof useBaixarXlsx>;
    daLista: boolean;
    /** Ela acaba de ser excluída: esta tela não pode mais perguntar por ela. */
    aoExcluir: () => void;
};

/** O que foi copiado, de onde para onde, e o que se faz com isso. É o mesmo na fila, rodando, pronta e quando falhou. */
export function CabecalhoDaCopia({ run, temResultado, xlsx, daLista, aoExcluir }: CabecalhoDaCopiaProps) {
    const [aberto, setAberto] = useState<"detalhes" | "avisos" | "excluir" | null>(null);
    const painel = (qual: typeof aberto) => ({ aberto: aberto === qual, aoFechar: () => setAberto(null) });
    const navegar = useNavigate();
    const cache = useQueryClient();

    const nome = run.nome || tituloDe(run);
    const pronta = run.status === "DONE";
    const gerando = gerandoXlsx(run, xlsx);
    const baixar = () => void xlsx.baixar(run.id, nome);
    const ditos = [fraseDoResultado(run), pronta && ondeGravou(run)?.replace(/\.$/, "")].filter(Boolean).map((dito) => `${dito}.`);
    const itens: ItemMenu[] = [{ rotulo: "Detalhes da cópia", icone: Info, aoEscolher: () => setAberto("detalhes") }];
    if (temResultado) itens.push({ rotulo: "Baixar XLSX", icone: Download, aoEscolher: baixar, motivo: gerando && "Já está sendo gerado" });
    itens.push("separador", {
        rotulo: "Excluir atribuição",
        icone: Trash2,
        destrutivo: true,
        aoEscolher: () => setAberto("excluir"),
        motivo: isRunActive(run.status) ? "Espere a cópia terminar" : undefined,
    });
    return (
        <>
            <CabecalhoPagina
                titulo={tituloCurtoDe(run)}
                apoio={
                    <div className="[overflow-wrap:anywhere]">
                        {run.nome && run.nome !== tituloDe(run) && <p className="text-foreground">{run.nome}</p>}
                        <p>{deOndeParaOnde(run)}</p>
                        <p>
                            {ditos.length > 0 && `${ditos.join(" ")} `}
                            {pronta && (
                                <span className="mr-3 empty:hidden">
                                    <EstadoDosDados escopo="atribuicao" id={run.id} soProblemas={run.linhas === 0} aoAbrir={() => setAberto("avisos")} />
                                </span>
                            )}
                            <button type="button" onClick={() => setAberto("detalhes")} className={cn(ELO, "-my-1 inline-flex min-h-7 items-center text-foreground")}>
                                Detalhes da cópia
                            </button>
                        </p>
                    </div>
                }
            >
                <Button variant="ghost" className="h-8 px-3" onClick={() => (daLista ? navegar(-1) : navegar("/atribuicoes"))}>
                    Voltar
                </Button>
                {temResultado && (
                    <Button className="h-8 px-3 aria-disabled:cursor-default aria-disabled:opacity-50" aria-disabled={!!gerando} onClick={() => !gerando && baixar()}>
                        <Download />
                        Baixar XLSX
                    </Button>
                )}
                <MenuAcoes rotulo="Mais ações" itens={itens} />
            </CabecalhoPagina>
            <PainelLateral titulo="Avisos" {...painel("avisos")}>
                <ListaDeAvisos escopo="atribuicao" id={run.id} />
            </PainelLateral>
            <PainelDaCopia run={run} {...painel("detalhes")} />
            <ExcluirAtribuicao
                run={run}
                nome={nome}
                gerando={!!gerando}
                {...painel("excluir")}
                aoExcluir={() => {
                    aoExcluir();
                    if (daLista) navegar(-1);
                    else navegar("/atribuicoes", { replace: true });
                    // Só marca: a lista busca ao abrir, e a tela que está saindo não pergunta pelo que não existe mais.
                    return cache.invalidateQueries({ queryKey: ["atribuicoes"], refetchType: "none" });
                }}
            />
        </>
    );
}

/** O que há a dizer sobre o XLSX: que está sendo gerado, ou por que não veio. */
export function RecadoDoXlsx({ run, xlsx }: Pick<CabecalhoDaCopiaProps, "run" | "xlsx">) {
    const gerando = gerandoXlsx(run, xlsx);
    const falha = xlsx.falha(run.id);
    if (gerando) return <p role="status">{gerando}</p>;
    return falha ? (
        <p role="alert" className="min-w-0 leading-5 [overflow-wrap:anywhere]">
            {falha}
        </p>
    ) : null;
}
