import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { LADOS, NOME_DO_LADO, type Lado } from "@/lib/bases";
import { Acao } from "../../regras/CamposDaRegra";
import { DOIS_LADOS, Prova, type Partes } from "./partes";
import { completo, convite, provaDaPrincipal, provaDaProtecao, provaDasPerdidas, provaDasProtecoes, sumida, VAZIO } from "./proposta";

/** As colunas que ligam as bases. A principal pode ser trocada, mas não sai. */
export function Chave({ proposta, escolhas, lida, mudar, lados, contagem, contado, erroDe, refDe, focarDepois }: Partes) {
    const { nova } = escolhas;
    const linhas = nova ? [...lida.chave, nova] : lida.chave;
    const tituloDa = (l: Lado, coluna: string) => {
        const daProposta = proposta.chave.find((c) => c[l] === coluna);
        return lados[l].planilha?.find((o) => o.valor === coluna)?.texto ?? (l === "a" ? daProposta?.tituloA : daProposta?.tituloB) ?? sumida(lados[l]);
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
                                            convite={convite(lados[l])}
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
