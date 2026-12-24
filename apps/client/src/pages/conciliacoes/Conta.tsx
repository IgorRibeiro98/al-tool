import { Link } from "react-router-dom";
import { ELO, NOME } from "@/components/razonete/estilo";
import { ListaDesatualizada } from "@/components/razonete/FalhaDaLista";
import { MostrarMaisAntigas } from "@/components/razonete/MostrarMaisAntigas";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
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

    return (
        <div className="px-5 pb-6 pt-2.5 text-sm">
            {lista.desatualizada && <ListaDesatualizada aoTentar={lista.tentarDeNovo} />}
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
            {!carregando && <MostrarMaisAntigas itens={jobs} idDoNome={idDoNome} {...lista.mais} />}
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
