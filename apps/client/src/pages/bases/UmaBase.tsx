import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useParams } from "react-router-dom";
import { CarregandoPagina } from "@/components/Layout";
import { useLerBase } from "@/hooks/useLerBase";
import { mensagemDoErro, naoExiste, podeExistir } from "@/hooks/useNotas";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import { falhaDaReleitura, lendo } from "@/lib/bases";
import { copiarSemMenosTipografico } from "@/lib/copiar";
import { CabecalhoDaBase } from "./CabecalhoDaBase";
import { leituraDe } from "./leitura";
import { MensagemDaBase } from "./MensagemDaBase";
import { PlanilhaBase } from "./PlanilhaBase";
import { NaoAbriu, NaoExiste, SemPlanilha } from "./SemPlanilha";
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
    const { base, erro, tentarDeNovo } = useUmaBase(id);
    const [automatica] = useLeituraAutomatica();
    const { ler, pedida, recusa } = useLerBase();
    const leitura = base && leituraDe(base, { automatica, pedida: pedida(base) });
    const emLeitura = !!base && lendo(base);
    /** A leitura foi vista daqui, e quem ouve a tela precisa saber que ela terminou. */
    const [acompanhou, setAcompanhou] = useState(false);
    useEffect(() => {
        if (emLeitura) setAcompanhou(true);
    }, [emLeitura]);

    if (naoExiste(erro)) return <NaoExiste />;
    if (!base || !leitura) {
        if (!erro) return <CarregandoPagina />;
        return <NaoAbriu mensagem={mensagemDoErro(erro)} aoTentar={() => void tentarDeNovo()} />;
    }

    const temPlanilha = leitura === "lida" || leitura === "releitura";
    const recusada = recusa(base);
    const semValor = temPlanilha && !base.coluna_valor;
    return (
        <>
            <CabecalhoDaBase base={base} leitura={leitura} aoLer={(pedido) => void ler(base, pedido)} aoExcluir={aoExcluir} />
            <p role="status" className="sr-only">
                {acompanhou && leitura === "lida" && "Arquivo lido."}
                {acompanhou && leitura === "releitura" && "A leitura falhou. Valem os dados de antes."}
            </p>
            {(leitura === "releitura" || recusada || semValor) && (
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
                </div>
            )}
            {temPlanilha ? (
                <PlanilhaBase base={base} />
            ) : (
                <SemPlanilha leitura={leitura} motivo={base.ingest_job?.erro || base.conversion_error} aoLer={() => void ler(base)} />
            )}
        </>
    );
}
