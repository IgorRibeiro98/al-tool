import { Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Falha } from "@/components/razonete/Falha";
import { Button } from "@/components/ui/button";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { useSoltoFora } from "@/hooks/useSoltoFora";
import { Conta } from "./Conta";
import { Paineis, type Acao, type Painel } from "./Paineis";
import { PrimeiroUso } from "./PrimeiroUso";
import { apoioDaLista } from "./textos";
import { useConciliacoes } from "./useConciliacoes";

/** A tela inicial: o que falta fazer e, embaixo, cada conciliação como uma linha do T. */
export default function Conciliacoes() {
    const lista = useConciliacoes();
    const [painel, setPainel] = useState<Painel | null>(null);
    const [exportacoes, setExportacoes] = useState<number[]>([]);
    useSoltoFora();

    const abrir = (id: number, nome: string, acao: Acao) => {
        if (acao === "exportar") setExportacoes((ids) => (ids.includes(id) ? ids : [...ids, id]));
        setPainel({ acao, id, nome, aberto: true });
    };
    const aoExcluir = (id: number) => {
        setExportacoes((ids) => ids.filter((i) => i !== id));
        return lista.atualizar();
    };

    // A linha de apoio existe sempre, mesmo vazia: sem ela, o T pularia quando uma rodada começa ou termina.
    const apoio = (lista.estado === "lista" && apoioDaLista(lista.jobs, lista.pendencias)) || "\u00a0";

    return (
        <div className="flex min-h-full flex-col">
            {/* Um painel aberto esconde do leitor de tela o resto da página, menos o que tem `aria-live`. */}
            <p role="status" aria-live="polite" className="sr-only">
                {/* A `key` troca o elemento: duas frases iguais seguidas também são uma mudança, e as duas são lidas. */}
                <span key={lista.anuncio.vez}>{lista.anuncio.texto}</span>
            </p>
            {lista.estado === "primeiro uso" ? (
                <PrimeiroUso />
            ) : (
                <>
                    <CabecalhoPagina titulo="Conciliações" apoio={apoio}>
                        <Button asChild variant="outline" className="h-8 px-3">
                            <Link to="/bases/new">
                                <Plus />
                                Importar base
                            </Link>
                        </Button>
                        <Button asChild className="h-8 px-3">
                            <Link to="/conciliacoes/new" {...FOCO_DA_LISTA}>
                                Nova conciliação
                            </Link>
                        </Button>
                    </CabecalhoPagina>
                    {lista.estado === "falha" ? (
                        <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">
                            <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível abrir a lista</h2>
                            <Falha mensagem={lista.mensagemDaFalha} aoTentar={lista.tentarDeNovo} />
                        </div>
                    ) : (
                        <Conta lista={lista} exportacoes={exportacoes} aoAbrir={abrir} />
                    )}
                </>
            )}
            <Paineis
                painel={painel}
                exportacoes={exportacoes}
                aoFechar={() => setPainel((p) => p && { ...p, aberto: false })}
                aoExcluir={aoExcluir}
            />
        </div>
    );
}
