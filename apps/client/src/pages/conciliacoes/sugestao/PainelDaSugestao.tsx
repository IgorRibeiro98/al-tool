import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { Campo } from "@/components/razonete/Campo";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { Opcao } from "@/components/razonete/Opcao";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, mensagemDoErro } from "@/hooks/useNotas";
import { LADOS, quantasLinhas } from "@/lib/bases";
import { COLUNA_SUMIU, type RegraSalva } from "@/services/sugestaoDeRegraService";
import { useColunasDaPlanilha } from "../colunasDaPlanilha";
import { Problema } from "../Problema";
import { Chave } from "./Chave";
import type { APropostaProps, Impede, Partes } from "./partes";
import {
    lerProposta,
    mudaOEstorno,
    NADA_MUDOU,
    oQueProcurar,
    paraSalvar,
    provaDoCancelamento,
    provaDoEstorno,
    tituloDaProposta,
    VAZIO,
    type Escolhas,
    type Lida,
} from "./proposta";
import { useSugestao, type BasesDaBusca } from "./useSugestao";
import { Valor } from "./Valor";

/** `null`: a etapa que a pessoa deixou desmarcada. A que a proposta não traz falta: ninguém decidiu nada sobre ela. */
export type RegraParaUsar = Pick<RegraSalva, "conciliacao"> & Partial<Omit<RegraSalva, "conciliacao">>;

type PainelDaSugestaoProps = {
    aberto: boolean;
    /** As marcadas de cada lado. A busca usa as do momento em que começa. */
    bases: BasesDaBusca;
    aoFechar: () => void;
    /** A regra já existe. O painel espera a promessa, e só então fecha. */
    aoSalvar: (salva: RegraParaUsar) => Promise<void>;
};

/** O que deu errado ao salvar, e o que a pessoa pode fazer. Sem `saida`, é corrigir e salvar de novo. */
type FalhaAoSalvar = {
    texto: string;
    saida?: "Procurar de novo" | "Tentar de novo";
    /** A base não é mais a da busca: até procurar de novo, salvar daria o mesmo erro. */
    velha?: boolean;
};

function oQueFalta(lida: Lida, { nova, outra }: Escolhas): Impede[] {
    const falta = (sim: boolean, campo: string, texto: string) => (sim ? [{ campo, texto }] : []);
    return [
        ...LADOS.flatMap((l) => falta(!!nova && !nova[l], `chave-${lida.chave.length}-${l}`, "Escolha a coluna.")),
        ...falta(!lida.valor, lida.escolhendo ? `valor-${outra?.a ? "b" : "a"}` : "valor", "Escolha a coluna de valor."),
        ...falta(lida.cancelar && !lida.cancelado, "cancelado", "Escolha o valor."),
        ...falta(!lida.nome.trim(), "nome", "Dê um nome à regra."),
    ];
}

/** A regra que os dados sugerem, com a prova de cada parte. Abrir já começa a busca, e nada é salvo sem a pessoa pedir. */
export function PainelDaSugestao({ aberto, bases, aoFechar, aoSalvar }: PainelDaSugestaoProps) {
    const { busca, comecar, cancelar, salvar: enviar } = useSugestao(bases);
    const { proposta } = busca;
    const cache = useQueryClient();
    const [escolhas, setEscolhas] = useState(NADA_MUDOU);
    /** Os campos que impediram o último Salvar. O que se abriu depois dele ainda não tem erro. */
    const [cobrados, setCobrados] = useState<string[]>([]);
    /** A chave e o valor da pessoa não puderam ser contados, e a busca recomeçou sem eles. */
    const [voltou, setVoltou] = useState(false);
    const [falha, setFalha] = useState<FalhaAoSalvar | null>(null);
    const [salvando, setSalvando] = useState(false);
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const ocupado = useRef(false);
    /** Criada, mas quem chama ainda não a usou: tentar de novo não pode criar outra. */
    const [salva, setSalva] = useState<RegraParaUsar | null>(null);

    const campos = useRef<Record<string, HTMLElement | null>>({});
    const refDe = (campo: string) => (elemento: HTMLElement | null) => {
        campos.current[campo] = elemento;
    };
    const focar = (campo: string) => campos.current[campo]?.focus();
    /** Para o campo que só existe depois da próxima renderização, ou quando o botão clicado sai dela. */
    const depois = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (depois.current) campos.current[depois.current]?.focus();
        depois.current = null;
    });

    // Antes de pintar: reaberto, o painel não pode mostrar a proposta da outra vez. Fechado ou fora da tela, cancela.
    useLayoutEffect(() => {
        if (!aberto) return;
        setEscolhas(NADA_MUDOU);
        setCobrados([]);
        setVoltou(false);
        setFalha(null);
        setSalva(null);
        void comecar();
        return cancelar;
    }, [aberto, comecar, cancelar]);

    const lida = proposta && lerProposta(proposta, escolhas);
    const impedem = lida ? oQueFalta(lida, escolhas) : [];
    const procurando = busca.estado === "procurando";

    /** As colunas que a tela conhece podem ser as de antes. */
    const lerColunas = useCallback(() => void cache.invalidateQueries({ queryKey: basesQueryKey }), [cache]);
    const falhaDaBusca = busca.falha;
    useEffect(() => {
        if (falhaDaBusca?.codigo === COLUNA_SUMIU) lerColunas();
    }, [falhaDaBusca, lerColunas]);

    const mudar = (partes: Partial<Escolhas>, procurar = false) => {
        const novas = { ...escolhas, ...partes };
        setEscolhas(novas);
        setVoltou(false);
        setFalha((f) => (f?.velha && !procurar ? f : null));
        const abriu = partes.nova === VAZIO ? "chave-" : partes.outra === VAZIO ? "valor" : null;
        if (abriu) setCobrados((campos) => campos.filter((c) => !c.startsWith(abriu)));
        if (procurar) void comecar(oQueProcurar(proposta, novas));
    };
    const procurarDeNovo = () => {
        focar("cancelar"); // o botão clicado vai sumir
        if (busca.falha?.definitiva) {
            const { nome, cancelar: tirar, cancelado, estornar } = escolhas;
            setCobrados([]);
            setVoltou(voltou || !!escolhas.chave || !!escolhas.valor);
            setEscolhas({ ...NADA_MUDOU, nome, cancelar: tirar, cancelado, estornar });
            setFalha(null);
            void comecar();
        } else {
            // Nada mudou desde então: o que voltou à proposta continua valendo.
            setFalha(null);
            void comecar(oQueProcurar(proposta, escolhas));
        }
    };
    const fechar = () => {
        if (ocupado.current) return;
        cancelar();
        aoFechar();
    };

    const criar = async (): Promise<RegraParaUsar | null> => {
        const { cancelamento, estorno } = proposta!;
        try {
            const criada = await enviar(paraSalvar(proposta!, lida!));
            return {
                conciliacao: criada.conciliacao,
                ...(estorno && { estorno: criada.estorno }),
                ...(cancelamento && { cancelamento: criada.cancelamento }),
            };
        } catch (erro) {
            const { status, data } = (erro as { response?: { status?: number; data?: { codigo?: string } } })?.response ?? {};
            const dito = mensagemDoErro(erro);
            if (status === 409 || data?.codigo === COLUNA_SUMIU) {
                lerColunas();
                setFalha({ texto: dito ?? "Uma das bases mudou depois da busca.", saida: "Procurar de novo", velha: true });
            } else if (status === 400 && dito) setFalha({ texto: dito });
            else setFalha({ texto: explicarFalha("Não foi possível salvar a regra", erro), saida: "Tentar de novo" });
            return null;
        }
    };
    const salvar = async () => {
        if (!aberto || ocupado.current) return;
        if (!salva) {
            if (busca.estado !== "pronta" || falha?.velha) return;
            setCobrados(impedem.map((i) => i.campo));
            if (impedem.length > 0) return focar(impedem[0].campo);
        }
        ocupado.current = true;
        focar("salvar"); // quem clicou em "Tentar de novo" vai perder o botão
        setSalvando(true);
        setFalha(null);
        const regra = salva ?? (await criar());
        let usada = false;
        if (regra) {
            setSalva(regra);
            try {
                await aoSalvar(regra);
                usada = true;
            } catch (erro) {
                console.error("a regra foi salva, mas não pôde ser usada", erro);
                setFalha({ texto: "A regra foi salva, mas não deu para usar nesta conciliação.", saida: "Tentar de novo" });
            }
        }
        ocupado.current = false;
        setSalvando(false);
        if (usada) aoFechar();
    };

    const recado: FalhaAoSalvar | null = falha ?? (busca.falha && { texto: busca.falha.texto, saida: "Procurar de novo" });
    const oQueHouve = recado && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Problema className="min-w-0 max-w-full">{recado.texto}</Problema>
            {recado.saida && (
                <Button variant="outline" size="sm" onClick={recado.saida === "Procurar de novo" ? procurarDeNovo : () => void salvar()}>
                    {recado.saida}
                </Button>
            )}
        </div>
    );
    const situacao = salvando ? "Salvando" : procurando && proposta ? busca.etapa : voltou && proposta ? "A chave e o valor voltaram ao que o app propôs." : "";
    const parado = salvando || busca.estado !== "pronta" || !!falha?.velha;

    return (
        <PainelLateral
            largo
            titulo={proposta ? tituloDaProposta(proposta) : "Montar regra pelos dados"}
            aberto={aberto}
            aoFechar={fechar}
            rodape={
                <div className="min-w-0 flex-1">
                    {proposta && oQueHouve && <div className="mb-3">{oQueHouve}</div>}
                    <div className="flex items-center justify-end gap-2">
                        <p role="status" className="mr-auto min-w-0 text-[13px] leading-5 text-muted-foreground">
                            {situacao}
                            {busca.estado === "pronta" && !salvando && <span className="sr-only">Proposta pronta</span>}
                        </p>
                        <Button ref={refDe("cancelar")} variant="outline" size="sm" className="aria-disabled:opacity-50" aria-disabled={salvando || undefined} onClick={fechar}>
                            Cancelar
                        </Button>
                        {proposta && (
                            <Button
                                ref={refDe("salvar")}
                                size="sm"
                                className="aria-disabled:cursor-default aria-disabled:opacity-50"
                                aria-disabled={(salva ? salvando : parado) || undefined}
                                onClick={() => void salvar()}
                            >
                                {salvando && <Loader2 aria-hidden="true" className="animate-spin" />}
                                Salvar e usar
                            </Button>
                        )}
                    </div>
                </div>
            }
        >
            {proposta && lida ? (
                <fieldset disabled={salvando || !!salva} className="min-w-0">
                    <AProposta
                        {...{ proposta, escolhas, lida, mudar, refDe }}
                        focarDepois={(campo) => (depois.current = campo)}
                        contagem={procurando ? "chegando" : busca.estado === "pronta" ? "pronta" : "sem"}
                        erros={impedem.filter((i) => cobrados.includes(i.campo))}
                    />
                </fieldset>
            ) : (
                (oQueHouve ?? (
                    <>
                        <BarraEmCurso />
                        <p role="status" className="mt-3 font-semibold leading-5">
                            {busca.etapa}
                        </p>
                        <p className="mt-1 leading-5">O app compara as duas bases para achar as colunas que as ligam. Nada é salvo sem você pedir.</p>
                    </>
                ))
            )}
        </PainelLateral>
    );
}

function AProposta(props: APropostaProps) {
    const { proposta, lida, escolhas, mudar, contagem, erros, refDe } = props;
    const partes: Partes = {
        ...props,
        lados: { a: useColunasDaPlanilha([proposta.bases.a.id]), b: useColunasDaPlanilha([proposta.bases.b.id]) },
        contado: (texto) => (contagem === "pronta" ? texto : contagem === "chegando" ? "Contando de novo" : "Falta contar de novo"),
        erroDe: (campo) => erros.find((e) => e.campo === campo)?.texto,
    };
    const { cancelamento, estorno } = proposta;
    const outraSoma = !!lida.valor && mudaOEstorno(proposta, lida.valor);
    return (
        <>
            {proposta.aviso && <p className="mb-4 leading-5">{proposta.aviso}</p>}
            <Parte titulo="Chave">
                <Chave {...partes} />
            </Parte>
            <Parte titulo="Valor">
                <Valor {...partes} />
            </Parte>
            {(cancelamento || estorno) && (
                <Parte titulo="Antes de conciliar">
                    <div className="-mx-2.5 mt-1 space-y-0.5">
                        {cancelamento && (
                            <Opcao
                                nome="Cancelamento"
                                detalhe={
                                    <>
                                        <span className="block">{[cancelamento.titulo, lida.cancelado].filter(Boolean).join(" = ")}</span>
                                        <span className="block">{provaDoCancelamento(cancelamento, lida.cancelado)}</span>
                                    </>
                                }
                                marcada={lida.cancelar}
                                aoMudar={(cancelar) => mudar({ cancelar })}
                            />
                        )}
                        {cancelamento && !cancelamento.cancelado && lida.cancelar && (
                            <div className="pb-2 pl-9 pr-2.5">
                                <CampoDeEscolha
                                    refCampo={refDe("cancelado")}
                                    rotulo="Valor que indica a nota cancelada"
                                    className="mt-0"
                                    valor={lida.cancelado}
                                    opcoes={cancelamento.valores.map(({ valor, linhas }) => ({ valor, texto: valor, detalhe: quantasLinhas(linhas) }))}
                                    aoEscolher={(cancelado) => mudar({ cancelado })}
                                    convite="Escolha o valor"
                                    erro={partes.erroDe("cancelado")}
                                />
                            </div>
                        )}
                        {estorno && (
                            <Opcao
                                nome="Estorno"
                                detalhe={
                                    <>
                                        <span className="block">
                                            {estorno.titulos.estornoC} e {estorno.titulos.documento}
                                            {!outraSoma && `, somando ${estorno.titulos.soma}`}
                                        </span>
                                        <span className="block">{outraSoma ? partes.contado(provaDoEstorno(estorno)) : provaDoEstorno(estorno)}</span>
                                    </>
                                }
                                marcada={lida.estornar}
                                aoMudar={(estornar) => mudar({ estornar })}
                            />
                        )}
                    </div>
                </Parte>
            )}
            <div className="border-t pt-4">
                <Campo
                    refCampo={refDe("nome")}
                    rotulo="Nome da regra"
                    className="mt-0"
                    valor={escolhas.nome ?? proposta.nome}
                    aoMudar={(nome) => mudar({ nome })}
                    erro={partes.erroDe("nome")}
                />
            </div>
        </>
    );
}

function Parte({ titulo, children }: { titulo: string; children: ReactNode }) {
    const id = useId();
    return (
        <section role="group" aria-labelledby={id} className="mb-4 border-t pt-3">
            <h3 id={id} className="titulo">
                {titulo}
            </h3>
            {children}
        </section>
    );
}
