import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { ELO, NOME } from "@/components/razonete/estilo";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LinhaConciliacao } from "./LinhaConciliacao";
import { LinhaPendencia } from "./LinhaPendencia";
import type { Acao } from "./Paineis";
import { criacaoDasRepetidas, idDoNome, nomeUnico } from "./textos";
import type { useConciliacoes } from "./useConciliacoes";

type ContaProps = { lista: ReturnType<typeof useConciliacoes>; exportacoes: number[]; aoAbrir: (id: number, nome: string, acao: Acao) => void };

/** O T: primeiro o que falta fazer, depois as conciliações, da mais nova para a mais antiga. */
export function Conta({ lista, exportacoes, aoAbrir }: ContaProps) {
    const { jobs, pendencias } = lista;
    const criadas = criacaoDasRepetidas(jobs);
    const carregando = lista.estado === "carregando";

    // O botão desce, ou some na última página: o foco vai para a primeira linha que chegou.
    const ultima = useRef<number | null>(null);
    useEffect(() => {
        const nova = ultima.current && jobs[jobs.findIndex((j) => j.id === ultima.current) + 1];
        if (!nova) return;
        ultima.current = null;
        document.getElementById(idDoNome(nova.id))?.focus();
    }, [jobs]);
    const mostrarMais = async () => {
        ultima.current = jobs[jobs.length - 1].id;
        if (!(await lista.mostrarMais())) ultima.current = null;
    };

    return (
        <div className="px-5 pb-6 pt-2.5 text-sm">
            {lista.desatualizada && (
                <div role="alert" className="mb-3 flex items-center gap-3">
                    <p>Não foi possível atualizar a lista.</p>
                    <button type="button" onClick={lista.tentarDeNovo} className={cn(ELO, "min-h-7")}>
                        Tentar de novo
                    </button>
                </div>
            )}
            <div role="table" aria-label="Conciliações" aria-busy={carregando}>
                <RazoneteCabecalho esquerda="Contábil" centro="Conciliação" direita={<div className="text-right">Fiscal</div>} />
                {carregando ? (
                    [0, 1, 2, 3].map((i) => <RazoneteLinha key={i} className="h-[92px]" />)
                ) : (
                    <>
                        {pendencias.map((p) => (
                            <LinhaPendencia key={p.periodo} pendencia={p} />
                        ))}
                        {jobs.map((job) => (
                            <LinhaConciliacao
                                key={job.id}
                                job={job}
                                criada={criadas.get(job.id)}
                                exportando={exportacoes.includes(job.id)}
                                aoAbrir={(acao) => aoAbrir(job.id, nomeUnico(job, criadas.get(job.id)), acao)}
                            />
                        ))}
                        {pendencias.length + jobs.length === 0 && <NenhumaAinda />}
                    </>
                )}
            </div>
            {!carregando && lista.haMais && (
                <div className="flex flex-col items-center gap-2 pt-4">
                    {lista.maisFalhou && <p role="alert">Não foi possível mostrar as mais antigas. Tente de novo.</p>}
                    <Button
                        variant="outline"
                        aria-disabled={lista.buscandoMais}
                        className="h-9 px-3"
                        onClick={() => !lista.buscandoMais && void mostrarMais()}
                    >
                        Mostrar mais antigas
                    </Button>
                </div>
            )}
        </div>
    );
}

/** Há bases, mas nenhuma forma um período por conciliar. */
function NenhumaAinda() {
    return (
        <RazoneteLinha
            className="[&>*]:py-3.5"
            centro={
                <>
                    <h2 className={NOME}>Nenhuma conciliação ainda</h2>
                    <p className="mt-0.5 leading-5 text-muted-foreground">Escolha as bases que já estão aqui e as regras, e o app compara.</p>
                    <Link to="/conciliacoes/new" className={cn(ELO, "mt-1 inline-flex min-h-7 items-center")}>
                        Nova conciliação
                    </Link>
                </>
            }
        />
    );
}
