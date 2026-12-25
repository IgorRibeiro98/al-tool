import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useParams } from "react-router-dom";
import { CarregandoPagina } from "@/components/Layout";
import { ELO } from "@/components/razonete/estilo";
import { useLerBase } from "@/hooks/useLerBase";
import { explicarFalha, mensagemDoErro, naoExiste, podeExistir } from "@/hooks/useNotas";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import { falhaDaReleitura, lendo } from "@/lib/bases";
import { copiarSemMenosTipografico } from "@/lib/copiar";
import { cn } from "@/lib/utils";
import { CabecalhoDaBase } from "./CabecalhoDaBase";
import { leituraDe } from "./leitura";
import { MensagemDaBase } from "./MensagemDaBase";
import { PlanilhaBase } from "./PlanilhaBase";
import { NaoAbriu, NaoExiste, PlanilhaNaoAbriu, SemPlanilha } from "./SemPlanilha";
import { SugestaoDeFormato } from "./SugestaoDeFormato";
import { usePlanilha } from "./usePlanilha";
import { useUmaBase } from "./useUmaBase";

export default function UmaBase() {
    const { id } = useParams();
    // Outra base é outra tela: nada da anterior pode sobrar enquanto a nova carrega.
    return <Tela key={id} id={Number(id)} />;
}

function Tela({ id }: { id: number }) {
    const [excluida, setExcluida] = useState(false);
    // Já saindo para a lista: ninguém mais pergunta por ela, e "não existe mais" não chega a aparecer.
    if (excluida) return null;
    // Já, e não junto da ida para a lista: enquanto o código dela não chega, o React guarda esta tela como estava.
    const aoExcluir = () => flushSync(() => setExcluida(true));
    return (
        <div className="flex h-full min-h-[420px] flex-col text-sm" onCopy={copiarSemMenosTipografico}>
            {podeExistir(id) ? <Conteudo id={id} aoExcluir={aoExcluir} /> : <NaoExiste />}
        </div>
    );
}

/** A planilha de um arquivo importado, ou por que ainda não há uma. */
function Conteudo({ id, aoExcluir }: { id: number; aoExcluir: () => void }) {
    const { base: cadastro, erro, tentarDeNovo } = useUmaBase(id);
    const [automatica] = useLeituraAutomatica();
    const { ler, pedida, recusa } = useLerBase();
    const leitura = cadastro && leituraDe(cadastro, { automatica, pedida: pedida(cadastro) });
    const temPlanilha = leitura === "lida" || leitura === "releitura";
    const { planilha, erro: erroDaPlanilha, tentarDeNovo: buscarPlanilha } = usePlanilha(cadastro, temPlanilha);
    const emLeitura = !!cadastro && lendo(cadastro);
    /** A leitura foi vista daqui, e quem ouve a tela precisa saber que ela terminou. */
    const [acompanhou, setAcompanhou] = useState(false);
    useEffect(() => {
        if (emLeitura) setAcompanhou(true);
    }, [emLeitura]);

    if (naoExiste(erro) || naoExiste(erroDaPlanilha)) return <NaoExiste />;
    if (!cadastro || !leitura) {
        if (!erro) return <CarregandoPagina />;
        return <NaoAbriu mensagem={mensagemDoErro(erro)} aoTentar={() => void tentarDeNovo()} />;
    }

    // O cabeçalho diz a coluna de valor e as linhas da planilha que está à vista, e não as da que ainda vem.
    const daPlanilha = planilha && { coluna_valor: planilha.coluna_valor, rowCount: planilha.linhas ?? cadastro.rowCount };
    const base = { ...cadastro, ...daPlanilha };
    const recusada = recusa(base);
    const semValor = temPlanilha && !base.coluna_valor;
    const naoAtualizou = !!planilha && !!erroDaPlanilha;
    return (
        <>
            <CabecalhoDaBase
                base={base}
                colunas={planilha?.colunas}
                leitura={leitura}
                aoLer={(pedido) => void ler(base, pedido)}
                aoExcluir={aoExcluir}
            />
            <p role="status" className="sr-only">
                {acompanhou && leitura === "lida" && "Arquivo lido."}
                {acompanhou && leitura === "releitura" && "A leitura falhou. Valem os dados de antes."}
            </p>
            {(leitura === "releitura" || recusada || semValor || naoAtualizou) && (
                <div className="shrink-0 px-5 pb-3">
                    {semValor && (
                        <p className="leading-5">
                            Escolha a coluna de valor para criar ABS e Inverter. Sem escolha, vale a coluna da primeira conciliação.
                        </p>
                    )}
                    {leitura === "releitura" && <MensagemDaBase>{falhaDaReleitura(base)}</MensagemDaBase>}
                    {recusada && (
                        <div role="alert">
                            <MensagemDaBase grave>{recusada}</MensagemDaBase>
                        </div>
                    )}
                    {naoAtualizou && (
                        <>
                            <div role="alert">
                                <MensagemDaBase grave>
                                    {explicarFalha("A base mudou, e a planilha nova não carregou", erroDaPlanilha)}
                                </MensagemDaBase>
                            </div>
                            <button type="button" onClick={buscarPlanilha} className={cn(ELO, "ml-[1.375rem] py-1")}>
                                Tentar de novo
                            </button>
                        </>
                    )}
                </div>
            )}
            {temPlanilha && <SugestaoDeFormato base={base} className="shrink-0 px-5 pb-3" />}
            {leitura !== "lida" && leitura !== "releitura" ? (
                <SemPlanilha leitura={leitura} motivo={base.ingest_job?.erro || base.conversion_error} aoLer={() => void ler(base)} />
            ) : planilha ? (
                <PlanilhaBase base={base} planilha={planilha} />
            ) : erroDaPlanilha ? (
                <PlanilhaNaoAbriu mensagem={mensagemDoErro(erroDaPlanilha)} aoTentar={buscarPlanilha} />
            ) : (
                <CarregandoPagina />
            )}
        </>
    );
}
