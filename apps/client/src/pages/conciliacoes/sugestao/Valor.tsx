import { useId, useLayoutEffect, useRef } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { Opcao, OpcaoUnica } from "@/components/razonete/Opcao";
import { RadioGroup } from "@/components/ui/radio-group";
import { LADOS, type Lado } from "@/lib/bases";
import type { ParDeColunas } from "@/services/sugestaoDeRegraService";
import { Problema } from "../Problema";
import { DOIS_LADOS, type Partes } from "./partes";
import { completo, convite, deMesmoConteudo, mesmoPar, mudaOEstorno, porQueEscolher, provaDoValor, sumida, VAZIO } from "./proposta";

const OUTRA = "outra";
const daOpcao = (par: ParDeColunas) => `par ${par.a} ${par.b}`;

/** A coluna de valor de cada lado e o sinal. Em dúvida, nada vem marcado. */
export function Valor({ proposta, escolhas, lida, mudar, lados, contagem, contado, erroDe, refDe }: Partes) {
    const { opcoes, valor, escolhendo, inverter } = lida;
    const id = useId();
    const marcada = useRef<HTMLDivElement>(null);
    const motivo = porQueEscolher(proposta);
    const erro = erroDe("valor");
    const outra = escolhas.outra ?? VAZIO;

    // Escolhido o valor, os campos dele saem da tela, e as opções travam enquanto se conta: o foco volta à marcada no
    // fim, se a pessoa não o levou a outro lugar.
    const devolver = useRef(false);
    useLayoutEffect(() => {
        if (!devolver.current || escolhendo || contagem === "chegando") return;
        devolver.current = false;
        const ativo = document.activeElement;
        // Sem dono, o foco fica na página ou no painel, que o segura.
        if (!ativo || ativo === document.body || ativo.matches("[role=dialog]"))
            marcada.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true]")?.focus();
    });

    const escolher = (qual: string) => {
        const opcao = opcoes.find((o) => daOpcao(o) === qual);
        if (opcao) {
            const contar = mudaOEstorno(proposta, opcao);
            devolver.current = contar;
            mudar({ valor: { a: opcao.a, b: opcao.b }, outra: null, sinal: null }, contar);
        }
        else mudar({ valor: null, outra: VAZIO, sinal: null });
    };
    const completar = (l: Lado, coluna: string) => {
        const par = { ...outra, [l]: coluna };
        if (!completo(par)) return mudar({ outra: par });
        // Durante uma contagem, as opções na tela são as de outra chave.
        const jaContada = contagem === "pronta" && proposta.valor.opcoes.some((o) => mesmoPar(o, par)) && !mudaOEstorno(proposta, par);
        devolver.current = true;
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
                <Problema id={`${id}-erro`} className="mt-1">
                    {erro}
                </Problema>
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
                                convite={convite(lados[l])}
                                sumiu={sumida(lados[l])}
                                desabilitado={!lados[l].planilha}
                                erro={contagem !== "pronta" && completo(outra) ? undefined : erroDe(`valor-${l}`)}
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
