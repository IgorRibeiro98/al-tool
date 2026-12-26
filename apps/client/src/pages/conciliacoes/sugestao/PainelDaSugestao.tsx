import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { Campo } from "@/components/razonete/Campo";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { Opcao, OpcaoUnica } from "@/components/razonete/Opcao";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, mensagemDoErro } from "@/hooks/useNotas";
import { LADOS, NOME_DO_LADO, quantasLinhas, type Lado } from "@/lib/bases";
import type { ParDeColunas, Proposta, RegraSalva } from "@/services/sugestaoDeRegraService";
import { Acao } from "../../regras/CamposDaRegra";
import { useColunasDaPlanilha } from "../colunasDaPlanilha";
import { Problema } from "../Problema";
import {
    completo,
    deMesmoConteudo,
    lerProposta,
    NADA_MUDOU,
    oQueProcurar,
    paraSalvar,
    porQueEscolher,
    provaDaPrincipal,
    provaDaProtecao,
    provaDoCancelamento,
    provaDoEstorno,
    provaDoValor,
    provaDasPerdidas,
    provaDasProtecoes,
    tituloDaProposta,
    VAZIO,
    type Escolhas,
    type Lida,
} from "./proposta";
import { useSugestao, type BasesDaBusca } from "./useSugestao";

type PainelDaSugestaoProps = {
    aberto: boolean;
    /** As marcadas de cada lado. A busca usa as do momento em que começa. */
    bases: BasesDaBusca;
    aoFechar: () => void;
    /** A regra já existe. O painel espera a promessa, e só então fecha. */
    aoSalvar: (salva: RegraSalva) => Promise<void>;
};

/** O que deu errado ao salvar, e o que a pessoa pode fazer. Sem `saida`, é corrigir e salvar de novo. */
type FalhaAoSalvar = { texto: string; saida?: "Procurar de novo" | "Tentar de novo" };
type Impede = { campo: string; texto: string };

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
    const [tentou, setTentou] = useState(false);
    const [falha, setFalha] = useState<FalhaAoSalvar | null>(null);
    const [salvando, setSalvando] = useState(false);
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const ocupado = useRef(false);
    /** Criada, mas quem chama ainda não a usou: tentar de novo não pode criar outra. */
    const [salva, setSalva] = useState<RegraSalva | null>(null);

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
        setTentou(false);
        setFalha(null);
        setSalva(null);
        void comecar();
        return cancelar;
    }, [aberto, comecar, cancelar]);

    const lida = proposta && lerProposta(proposta, escolhas);
    const impedem = lida ? oQueFalta(lida, escolhas) : [];
    const procurando = busca.estado === "procurando";

    const mudar = (partes: Partial<Escolhas>, procurar = false) => {
        const novas = { ...escolhas, ...partes };
        setEscolhas(novas);
        setFalha(null);
        if (procurar) void comecar(oQueProcurar(proposta, novas));
    };
    const procurarDeNovo = () => {
        focar("cancelar"); // o botão clicado vai sumir
        if (busca.falha?.definitiva) {
            setTentou(false);
            setEscolhas({ ...NADA_MUDOU, nome: escolhas.nome });
            setFalha(null);
            void comecar();
        } else mudar({}, true);
    };
    const fechar = () => {
        if (ocupado.current) return;
        cancelar();
        aoFechar();
    };

    const criar = async () => {
        try {
            return await enviar(paraSalvar(proposta!, lida!));
        } catch (erro) {
            const resposta = (erro as { response?: { status?: number } })?.response;
            if (resposta?.status === 409) {
                // As colunas que a tela conhece podem ser as de antes.
                void cache.invalidateQueries({ queryKey: basesQueryKey });
                setFalha({ texto: mensagemDoErro(erro) ?? "Uma das bases mudou depois da busca.", saida: "Procurar de novo" });
            } else if (resposta?.status === 400 && mensagemDoErro(erro)) setFalha({ texto: mensagemDoErro(erro)! });
            else setFalha({ texto: explicarFalha("Não foi possível salvar a regra", erro), saida: "Tentar de novo" });
            return null;
        }
    };
    const salvar = async () => {
        if (!aberto || ocupado.current) return;
        if (!salva) {
            if (busca.estado !== "pronta") return;
            setTentou(true);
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
    const situacao = salvando ? "Salvando" : procurando && proposta ? busca.etapa : "";
    const parado = salvando || busca.estado !== "pronta";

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
                        erros={tentou ? impedem : []}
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

type APropostaProps = {
    proposta: Proposta;
    escolhas: Escolhas;
    lida: Lida;
    /** `procurar`: a mudança pede contagens novas. */
    mudar: (partes: Partial<Escolhas>, procurar?: boolean) => void;
    /** Se as contagens da proposta são as do que está na tela. */
    contagem: "chegando" | "pronta" | "sem";
    erros: Impede[];
    refDe: (campo: string) => (elemento: HTMLElement | null) => void;
    focarDepois: (campo: string) => void;
};
type Partes = APropostaProps & {
    lados: Record<Lado, ReturnType<typeof useColunasDaPlanilha>>;
    /** O texto, se a contagem é a do que está na tela. */
    contado: (texto: string) => string;
    erroDe: (campo: string) => string | undefined;
};

function AProposta(props: APropostaProps) {
    const { proposta, lida, escolhas, mudar, contagem, erros, refDe } = props;
    const partes: Partes = {
        ...props,
        lados: { a: useColunasDaPlanilha([proposta.bases.a.id]), b: useColunasDaPlanilha([proposta.bases.b.id]) },
        contado: (texto) => (contagem === "pronta" ? texto : contagem === "chegando" ? "Contando de novo" : "Falta contar de novo"),
        erroDe: (campo) => erros.find((e) => e.campo === campo)?.texto,
    };
    const { cancelamento, estorno } = proposta;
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
                                            {lida.valor && lida.valor.a !== estorno.soma && `, somando ${estorno.titulos.soma}`}
                                        </span>
                                        <span className="block">{provaDoEstorno(estorno)}</span>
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

const Prova = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-5 [overflow-wrap:anywhere]">{children}</p>;

/** Um par de colunas, a da contábil e a da fiscal. */
const DOIS_LADOS = "grid grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] gap-x-2";

function Chave({ proposta, escolhas, lida, mudar, lados, contagem, contado, erroDe, refDe, focarDepois }: Partes) {
    const { nova } = escolhas;
    const linhas = nova ? [...lida.chave, nova] : lida.chave;
    const tituloDa = (l: Lado, coluna: string) => {
        const daProposta = proposta.chave.find((c) => c[l] === coluna);
        return lados[l].planilha?.find((o) => o.valor === coluna)?.texto ?? (l === "a" ? daProposta?.tituloA : daProposta?.tituloB) ?? coluna;
    };
    const titulos = lida.chave.map((par) => LADOS.map((l) => tituloDa(l, par[l])));

    const evitam = provaDasProtecoes(titulos.slice(1));
    const perdem = provaDasPerdidas(proposta.contagem.perdidas, lida.chave.length - 1);

    const trocar = (i: number, l: Lado, coluna: string) => {
        const linha = { ...linhas[i], [l]: coluna };
        if (i < lida.chave.length) mudar({ chave: lida.chave.map((c, j) => (j === i ? linha : c)) }, true);
        else if (completo(linha)) mudar({ chave: [...lida.chave, linha], nova: null }, true);
        else mudar({ nova: linha });
    };
    const remover = (i: number) => {
        focarDepois("acrescentar");
        if (i < lida.chave.length) mudar({ chave: lida.chave.filter((_, j) => j !== i) }, true);
        else mudar({ nova: null });
    };

    const acrescentar = () => {
        if (nova) return;
        focarDepois(`chave-${linhas.length}-a`);
        mudar({ nova: VAZIO });
    };

    return (
        <>
            <div aria-hidden="true" className={`${DOIS_LADOS} mt-1 text-[13px] text-muted-foreground`}>
                <span>Contábil</span>
                <span />
                <span>Fiscal</span>
            </div>
            {linhas.map((par, i) => {
                const oQue = i === 0 ? "Coluna principal" : `${i + 1}ª coluna da chave`;
                const daProposta = i < lida.chave.length;
                const prova = i === 0 ? contado(provaDaPrincipal(proposta.contagem)) : daProposta ? provaDaProtecao(titulos[i]) : null;
                return (
                    <div key={i} className={i === 0 ? "mt-1" : "mt-3"}>
                        <div className={DOIS_LADOS}>
                            {LADOS.map((l) => {
                                const emOutra = new Set(linhas.filter((_, j) => j !== i).map((c) => c[l]));
                                return [
                                    l === "b" && (
                                        <span key="igual" aria-hidden="true" className="pt-2 text-center leading-5">
                                            =
                                        </span>
                                    ),
                                    <div key={l} className="min-w-0">
                                        <CampoDeEscolha
                                            refCampo={refDe(`chave-${i}-${l}`)}
                                            rotuloNaEspinha
                                            rotulo={`${oQue}, ${NOME_DO_LADO[l]}`}
                                            valor={par[l]}
                                            opcoes={(lados[l].planilha ?? []).filter((o) => !emOutra.has(o.valor))}
                                            aoEscolher={(coluna) => trocar(i, l, coluna)}
                                            convite={lados[l].planilha ? "Escolha a coluna" : lados[l].falha ? "Não carregou" : "Carregando"}
                                            sumiu={par[l] && tituloDa(l, par[l])}
                                            desabilitado={!lados[l].planilha}
                                            // Uma vez só: é a mesma para todos os campos.
                                            falha={i === 0 ? lados[l].falha : undefined}
                                            erro={erroDe(`chave-${i}-${l}`)}
                                        />
                                    </div>,
                                ];
                            })}
                        </div>
                        <div className="mt-1 flex min-h-7 items-center justify-between gap-3">
                            <div className="min-w-0">{prova && <Prova>{prova}</Prova>}</div>
                            {i > 0 && (
                                <Acao
                                    aria-label={daProposta ? `Remover ${tituloDa("a", par.a)} da chave` : "Remover a coluna nova"}
                                    className="shrink-0 text-[13px] font-normal text-muted-foreground hover:text-foreground"
                                    onClick={() => remover(i)}
                                >
                                    Remover
                                </Acao>
                            )}
                        </div>
                    </div>
                );
            })}
            {evitam && <Prova>{evitam}</Prova>}
            {/* Velha, a frase guarda o lugar da que vem: sem ela, tudo embaixo subiria e desceria a cada contagem. */}
            {perdem && (
                <div className={contagem === "pronta" ? undefined : "invisible"}>
                    <Prova>{perdem}</Prova>
                </div>
            )}
            <Acao
                ref={refDe("acrescentar")}
                className="-mx-1 mt-1 aria-disabled:cursor-default aria-disabled:opacity-50"
                // Uma de cada vez. Sem sumir: é para ela que o foco vai quando uma linha sai.
                aria-disabled={!!nova || undefined}
                onClick={acrescentar}
            >
                Acrescentar coluna
            </Acao>
        </>
    );
}

const OUTRA = "outra";
const daOpcao = (par: ParDeColunas) => `par ${par.a} ${par.b}`;

function Valor({ proposta, escolhas, lida, mudar, lados, contagem, contado, erroDe, refDe }: Partes) {
    const { opcoes, valor, escolhendo, inverter } = lida;
    const id = useId();
    const marcada = useRef<HTMLDivElement>(null);
    const motivo = porQueEscolher(proposta);
    const erro = erroDe("valor");
    const outra = escolhas.outra ?? VAZIO;

    // Contada a escolhida, os campos saem da tela, e um deles podia ter o foco.
    const escolhia = useRef(escolhendo);
    useLayoutEffect(() => {
        if (escolhia.current && !escolhendo && document.activeElement === document.body)
            marcada.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true]")?.focus();
        escolhia.current = escolhendo;
    });

    const escolher = (qual: string) => {
        const opcao = opcoes.find((o) => daOpcao(o) === qual);
        if (opcao) mudar({ valor: { a: opcao.a, b: opcao.b }, outra: null, sinal: null });
        else mudar({ valor: null, outra: VAZIO, sinal: null });
    };
    const completar = (l: Lado, coluna: string) => {
        const par = { ...outra, [l]: coluna };
        if (!completo(par)) return mudar({ outra: par });
        const jaContada = proposta.valor.opcoes.some((o) => o.a === par.a && o.b === par.b);
        mudar({ outra: par, valor: par, sinal: null }, !jaContada);
    };

    return (
        <>
            {motivo && (
                <p id={`${id}-motivo`} className="mt-1 leading-5">
                    {motivo}
                </p>
            )}
            {opcoes.length > 0 && (
                <div ref={marcada}>
                    <RadioGroup
                        aria-label="Coluna de valor"
                        aria-describedby={[motivo && `${id}-motivo`, erro && `${id}-erro`].filter(Boolean).join(" ") || undefined}
                        aria-invalid={erro ? true : undefined}
                        // A escolhida vai na busca em curso: outra, só depois dela.
                        disabled={contagem === "chegando"}
                        className="-mx-2.5 mt-1 gap-0.5"
                        value={escolhendo ? OUTRA : valor ? daOpcao(valor) : ""}
                        onValueChange={escolher}
                    >
                        {opcoes.map((o, i) => (
                            <div key={daOpcao(o)} ref={i === 0 ? (elemento) => refDe("valor")(elemento?.querySelector("[role=radio]") ?? null) : undefined}>
                                <OpcaoUnica
                                    valor={daOpcao(o)}
                                    nome={`${o.tituloA} = ${o.tituloB}`}
                                    detalhe={
                                        <>
                                            <span className="block">{contado(provaDoValor(o, o === valor ? inverter : o.inverter))}</span>
                                            {deMesmoConteudo(o) && <span className="block">{deMesmoConteudo(o)}</span>}
                                        </>
                                    }
                                    marcada={o === valor}
                                />
                            </div>
                        ))}
                        <OpcaoUnica valor={OUTRA} nome="Outra coluna" detalhe="Escolha entre todas as das duas bases" marcada={escolhendo} />
                    </RadioGroup>
                </div>
            )}
            {erro && (
                <p id={`${id}-erro`} className="mt-1 text-[13px] leading-5">
                    {erro}
                </p>
            )}
            {escolhendo && (
                <div className={`${DOIS_LADOS} mt-2`}>
                    {LADOS.map((l) => (
                        <div key={l} className={l === "b" ? "col-start-3 min-w-0" : "min-w-0"}>
                            <CampoDeEscolha
                                refCampo={refDe(`valor-${l}`)}
                                rotulo={l === "a" ? "Valor na contábil" : "Valor na fiscal"}
                                className="mt-0"
                                valor={outra[l]}
                                opcoes={lados[l].planilha ?? []}
                                aoEscolher={(coluna) => completar(l, coluna)}
                                convite={lados[l].planilha ? "Escolha a coluna" : lados[l].falha ? "Não carregou" : "Carregando"}
                                sumiu="Carregando"
                                desabilitado={!lados[l].planilha}
                                erro={completo(outra) ? undefined : erroDe(`valor-${l}`)}
                            />
                        </div>
                    ))}
                </div>
            )}
            {valor && (
                <div className="-mx-2.5 mt-0.5">
                    <Opcao
                        nome="Inverter o sinal da fiscal"
                        marcada={inverter}
                        aoMudar={(sim) => mudar({ sinal: { a: valor.a, b: valor.b, inverter: sim } })}
                    />
                </div>
            )}
        </>
    );
}
