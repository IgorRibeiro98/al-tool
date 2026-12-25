import { useQueryClient } from "@tanstack/react-query";
import { Download, Info, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { MenuAcoes } from "@/components/razonete/MenuAcoes";
import { Button } from "@/components/ui/button";
import { data } from "@/lib/formato";
import { ExcluirConciliacao } from "./ExcluirConciliacao";
import { PainelExportar } from "./PainelExportar";
import { PainelRodada } from "./PainelRodada";

/** O título da conciliação e o que se faz com ela. É o mesmo na fila, rodando, com resultado e quando falhou. */
export function CabecalhoDaRodada({ job }: { job: JobConciliacao }) {
    const [aberto, setAberto] = useState<"exportar" | "rodada" | "excluir" | null>(null);
    const fechar = () => setAberto(null);
    const cache = useQueryClient();
    const navegar = useNavigate();

    const titulo = job.nome || `Conciliação ${job.id}`;
    const criada = data(job.created_at);
    const pronta = job.status === "DONE";
    return (
        <>
            <CabecalhoPagina
                titulo={titulo}
                apoio={
                    <>
                        {criada && `Criada em ${criada}. `}
                        {!job.etapas.includes("conciliacao") && "Esta rodada não comparou as bases. "}
                        <button
                            type="button"
                            onClick={() => setAberto("rodada")}
                            className="-my-1 inline-flex min-h-7 items-center rounded text-foreground underline decoration-linha underline-offset-4 hover:decoration-foreground"
                        >
                            Detalhes da rodada
                        </button>
                    </>
                }
            >
                {(pronta || job.status === "FAILED") && (
                    <>
                        {pronta && (
                            <Button className="h-8 px-3" onClick={() => setAberto("exportar")}>
                                <Download />
                                Exportar
                            </Button>
                        )}
                        <MenuAcoes
                            rotulo="Mais ações"
                            itens={[
                                { rotulo: "Detalhes da rodada", icone: Info, aoEscolher: () => setAberto("rodada") },
                                { rotulo: "Rodar de novo", icone: RefreshCw, aoEscolher: () => navegar(`/conciliacoes/new?de=${job.id}`) },
                                "separador",
                                { rotulo: "Excluir conciliação", icone: Trash2, destrutivo: true, aoEscolher: () => setAberto("excluir") },
                            ]}
                        />
                    </>
                )}
            </CabecalhoPagina>
            {pronta && <PainelExportar jobId={job.id} aberto={aberto === "exportar"} aoFechar={fechar} />}
            <PainelRodada jobId={job.id} aberto={aberto === "rodada"} aoFechar={fechar} />
            <ExcluirConciliacao
                id={job.id}
                titulo={titulo}
                aberto={aberto === "excluir"}
                aoFechar={fechar}
                aoExcluir={() => {
                    navegar("/", { replace: true });
                    // Só marca: a lista busca ao abrir, e a tela que está saindo não pergunta pelo que não existe mais.
                    return cache.invalidateQueries({ queryKey: ["conciliacoes"], refetchType: "none" });
                }}
            />
        </>
    );
}
