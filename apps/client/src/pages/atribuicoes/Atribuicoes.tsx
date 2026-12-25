import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ContaVazia } from "@/components/ContaVazia";
import { ListaDeAvisos } from "@/components/ListaDeAvisos";
import { Anuncio } from "@/components/razonete/Anuncio";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { ELO } from "@/components/razonete/estilo";
import { ListaNaoAbriu } from "@/components/razonete/FalhaDaLista";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { useFocoDeQuemSai } from "@/hooks/useFocoDeQuemSai";
import { useSoltoFora } from "@/hooks/useSoltoFora";
import { isExportStatusActive } from "@/lib/conciliacaoStatus";
import { cn } from "@/lib/utils";
import type { AtribuicaoRun } from "@/services/atribuicaoService";
import { FiltrosSituacao } from "../resultado/FiltrosSituacao";
import { Copias } from "./Copias";
import { ExcluirAtribuicao } from "./ExcluirAtribuicao";
import { PARA_QUE_SERVE } from "./NenhumaAtribuicao";
import { SITUACOES, TODAS } from "./situacoes";
import { DA_LISTA, idDoNome } from "./textos";
import { useAtribuicoes } from "./useAtribuicoes";
import { useBaixarXlsx } from "./useBaixarXlsx";
import { useIniciar } from "./useIniciar";

/** As cópias de colunas de uma base para a outra. */
export default function Atribuicoes() {
    const [url, setUrl] = useSearchParams();
    const situacao = SITUACOES.find((s) => s.id === url.get("situacao")) ?? TODAS;
    const lista = useAtribuicoes(situacao.status);
    const inicio = useIniciar(lista.atualizar);
    const xlsx = useBaixarXlsx(lista.atualizar);
    const guardarLugar = useFocoDeQuemSai(lista.runs);
    const filtros = useRef<HTMLDivElement>(null);
    // `aberto` falso guarda de quem era: a linha some antes de o painel ou o diálogo sair da tela.
    const [avisos, setAvisos] = useState<{ id: number; aberto: boolean } | null>(null);
    const [exclusao, setExclusao] = useState<{ run: AtribuicaoRun; nome: string; aberto: boolean } | null>(null);
    useSoltoFora();

    const filtrar = (id: string) => {
        const nova = new URLSearchParams(url);
        if (id === TODAS.id) nova.delete("situacao");
        else nova.set("situacao", id);
        setUrl(nova, { replace: true });
    };
    const primeiroUso = lista.estado === "nenhuma" && lista.bases.length === 0;
    /** Pelo que a lista diz agora: ela pode ter mudado com o diálogo aberto. */
    const gerando = (id: number) =>
        !!xlsx.andamento(id) || isExportStatusActive(lista.runs.find((r) => r.id === id)?.export_status);

    return (
        <div className="flex min-h-full flex-col">
            <Anuncio {...lista.anuncio} />
            <CabecalhoPagina titulo="Atribuições" apoio="Copiam colunas de uma base para a outra, pela chave.">
                {!primeiroUso && (
                    <Button asChild className="h-8 px-3">
                        <Link to="/atribuicoes/new" state={DA_LISTA} {...FOCO_DA_LISTA}>
                            Nova atribuição
                        </Link>
                    </Button>
                )}
            </CabecalhoPagina>
            {lista.estado === "falha" ? (
                <ListaNaoAbriu mensagem={lista.mensagemDaFalha} aoTentar={lista.tentarDeNovo} />
            ) : primeiroUso ? (
                <ContaVazia colunas="minmax(0,1fr) minmax(260px,.9fr) minmax(0,1fr)">
                    <h2 className="titulo text-[17px] leading-6">Depois disso</h2>
                    <p className="mb-3 mt-2">{PARA_QUE_SERVE}</p>
                    <p className="text-muted-foreground">Você escolhe as colunas e a chave, e o app mostra quantas linhas acharam par.</p>
                </ContaVazia>
            ) : (
                <div className="px-5 pb-6 text-sm">
                    {lista.estado === "lista" && (
                        <div ref={filtros} className="pb-2">
                            <FiltrosSituacao
                                filtros={SITUACOES.map(({ id, nome, status }) => ({
                                    id,
                                    nome,
                                    total: status ? (lista.porSituacao?.[status] ?? 0) : lista.total,
                                }))}
                                atual={situacao.id}
                                aoEscolher={filtrar}
                            />
                        </div>
                    )}
                    <Copias
                        lista={lista}
                        acoes={{
                            inicio,
                            xlsx,
                            aoVerAvisos: ({ id }) => setAvisos({ id, aberto: true }),
                            aoExcluir: (run, nome) => setExclusao({ run, nome, aberto: true }),
                            aoFocar: (id) => guardarLugar(idDoNome(id)),
                        }}
                    />
                    {lista.estado === "lista" && lista.runs.length === 0 && !lista.trocando && (
                        <div className="flex flex-wrap items-center gap-x-3 px-4 py-3">
                            <p role="status" className="leading-5">
                                {situacao.nenhuma}
                            </p>
                            <button
                                type="button"
                                onClick={() => {
                                    filtrar(TODAS.id);
                                    filtros.current?.querySelector("button")?.focus();
                                }}
                                className={cn(ELO, "min-h-7")}
                            >
                                Limpar filtro
                            </button>
                        </div>
                    )}
                </div>
            )}
            {avisos && (
                <PainelLateral titulo="Avisos" aberto={avisos.aberto} aoFechar={() => setAvisos({ ...avisos, aberto: false })}>
                    <ListaDeAvisos escopo="atribuicao" id={avisos.id} />
                </PainelLateral>
            )}
            {exclusao && (
                <ExcluirAtribuicao
                    {...exclusao}
                    gerando={gerando(exclusao.run.id)}
                    aoFechar={() => setExclusao({ ...exclusao, aberto: false })}
                    aoExcluir={lista.atualizar}
                />
            )}
        </div>
    );
}
