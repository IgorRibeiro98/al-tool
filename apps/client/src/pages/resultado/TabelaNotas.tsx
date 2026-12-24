import type { ReactNode } from "react";
import { MarcaSituacao } from "@/components/razonete/Situacao";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { diferenca, inteiro, valor } from "@/lib/formato";
import { SITUACOES } from "@/lib/situacao";
import { cn } from "@/lib/utils";
import type { FiltroNotas, Nota, PaginaDeNotas } from "@/services/notasService";
import { APOIO, CelulaDeTexto, CelulaDeValor, CelulaVazia, Titulo } from "./celulas";
import type { Lado } from "./filtros";
import { Grade, type GradeProps } from "./Grade";
import { colunasPedidas, larguraDeNumero, largurasDasColunas, letrasDosNumeros } from "./medidas";
import { Paginacao } from "./Paginacao";

/** O que as duas tabelas do resultado recebem. */
export type TabelaProps = Pick<GradeProps, "lista" | "indice" | "aoSelecionar" | "atualizando" | "vazio"> & {
    pagina: PaginaDeNotas;
    /** O pedido que trouxe a página: diz quais colunas as linhas têm. */
    pedido: FiltroNotas;
    aoAndar: (passo: 1 | -1) => void;
};

const NOME_DO_LADO = { a: "contábil", b: "fiscal" } as const;
const NOME_DA_SITUACAO = Object.fromEntries(SITUACOES.map((s) => [s.id, s.nome]));

/** O T: uma nota por linha, contábil à esquerda, fiscal à direita e a diferença na espinha. */
export function TabelaNotas({
    pagina,
    pedido,
    bases,
    porDiferenca,
    aoOrdenar,
    aoAndar,
    vazio,
    ...grade
}: TabelaProps & { bases: Record<Lado, ReactNode>; porDiferenca: boolean; aoOrdenar: () => void }) {
    const { data: notas, somas, total } = pagina;
    // Só há o que ordenar, e o que somar, onde houve comparação.
    const semComparacao = pedido.situacao === "nao" || pedido.situacao === "nav";
    const somaDaDiferenca = pedido.situacao === "dif" && total > 0 ? diferenca(somas.diferenca) : "";

    const doValor = larguraDeNumero(
        letrasDosNumeros([valor(somas.a), valor(somas.b), ...notas.flatMap((n) => [valor(n.valorA), valor(n.valorB)])]),
    );
    const daEspinha = larguraDeNumero(
        letrasDosNumeros([somaDaDiferenca, ...notas.map((n) => (n.diferenca === null ? "" : diferenca(n.diferenca)))]),
    );
    // Os dois lados com a mesma largura: a espinha fica no meio, e não muda de lugar com o conteúdo.
    const colunas = `minmax(0,1fr) max(124px,${daEspinha}) minmax(0,1fr)`;

    const lados = {
        a: { nome: "a" as const, colunas: colunasPedidas(pagina.colunas.a, pedido.colunasA), linhas: notas.map((n) => n.a) },
        b: { nome: "b" as const, colunas: colunasPedidas(pagina.colunas.b, pedido.colunasB), linhas: notas.map((n) => n.b) },
    };
    /** Um lado de uma linha: o valor fica sempre encostado na espinha. */
    const montar = (lado: Lado, celulas: ReactNode, celulaDoValor: ReactNode, className?: string) => {
        const larguras = largurasDasColunas(lados[lado].colunas, lados[lado].linhas, [doValor]);
        const ordem = lado === "a" ? [...larguras, doValor] : [doValor, ...larguras];
        return (
            <div
                className={cn("grid h-full [&>*]:min-w-0", lado === "a" && "justify-end", className)}
                style={{ gridTemplateColumns: ordem.join(" ") }}
            >
                {lado === "b" && celulaDoValor}
                {celulas}
                {lado === "a" && celulaDoValor}
            </div>
        );
    };
    const largura = (lado: Lado) => ({ gridColumn: `span ${Math.max(1, lados[lado].colunas.length)}` });

    const titulos = (lado: Lado) =>
        montar(
            lado,
            lados[lado].colunas.length > 0 ? (
                lados[lado].colunas.map((c) => (
                    <Titulo key={c.nome} texto={c.titulo} lado={NOME_DO_LADO[lado]} numero={c.monetaria} />
                ))
            ) : (
                <span />
            ),
            <Titulo texto={lado === "b" && pagina.sinalInvertido ? "Valor (sinal invertido)" : "Valor"} lado={NOME_DO_LADO[lado]} numero />,
            "items-end",
        );

    const ladoDaNota = (nota: Nota, lado: Lado) => {
        const [linhas, soma, valores] = lado === "a" ? [nota.linhasA, nota.valorA, nota.a] : [nota.linhasB, nota.valorB, nota.b];
        if (linhas === 0) {
            return (
                <div className="h-full px-2 py-1">
                    <div
                        role="gridcell"
                        aria-colspan={lados[lado].colunas.length + 1}
                        className={cn(
                            "flex h-full items-center justify-center rounded border border-dashed border-linha text-[13px] leading-none",
                            APOIO,
                        )}
                    >
                        {lado === "a" ? "só existe na fiscal" : "só existe na contábil"}
                    </div>
                </div>
            );
        }
        // Sem nenhuma coluna à vista, ainda é preciso dizer que o valor é uma soma.
        const mostradas = lados[lado].colunas.length > 0 ? lados[lado].colunas : [undefined];
        return montar(
            lado,
            mostradas.map((c, i) => (
                <CelulaDeTexto key={c?.nome ?? "nenhuma"} coluna={c} valor={c && valores?.[c.nome]} mais={i === 0 ? linhas - 1 : 0} />
            )),
            <CelulaDeValor>
                {nota.grupo === "Valor ilegível" && soma === null ? (
                    <span className={cn("font-normal", APOIO)}>ilegível</span>
                ) : (
                    valor(soma)
                )}
            </CelulaDeValor>,
        );
    };

    return (
        <Grade
            {...grade}
            rotulo="Notas"
            quantas={notas.length}
            cabecalho={
                <>
                    <RazoneteCabecalho
                        colunas={colunas}
                        className="[&>*]:px-2"
                        esquerda={<NomeDoLado nome="Contábil" bases={bases.a} />}
                        direita={
                            <div className="text-right">
                                <NomeDoLado nome="Fiscal" bases={bases.b} />
                            </div>
                        }
                    />
                    <RazoneteLinha
                        dividida
                        colunas={colunas}
                        className="min-h-7"
                        esquerda={titulos("a")}
                        centro={
                            <div
                                role="columnheader"
                                aria-label="Diferença"
                                aria-sort={!semComparacao && porDiferenca ? "descending" : undefined}
                                className="flex h-full items-end justify-center px-1 text-[13px] leading-5"
                            >
                                {semComparacao ? (
                                    <span className="py-1 text-muted-foreground">Diferença</span>
                                ) : (
                                    <BotaoDeOrdem ligada={porDiferenca} aoClicar={aoOrdenar} />
                                )}
                            </div>
                        }
                        direita={titulos("b")}
                    />
                </>
            }
            linha={(i, selecao) => {
                const nota = notas[i];
                return (
                    <RazoneteLinha
                        key={nota.id}
                        {...selecao}
                        dividida
                        colunas={colunas}
                        esquerda={ladoDaNota(nota, "a")}
                        centro={<Espinha nota={nota} />}
                        direita={ladoDaNota(nota, "b")}
                    />
                );
            }}
            vazio={
                <RazoneteLinha
                    dividida
                    colunas={colunas}
                    className="[&>*]:shadow-none"
                    esquerda={<CelulaVazia>{vazio}</CelulaVazia>}
                />
            }
            fundo={
                <div aria-hidden="true" className="grid flex-1" style={{ gridTemplateColumns: colunas }}>
                    <div className="col-start-2 border-x-2 border-foreground" />
                </div>
            }
            rodape={
                <RazoneteLinha
                    dividida
                    colunas={colunas}
                    className="border-t border-foreground [&>*]:shadow-none"
                    esquerda={montar(
                        "a",
                        <div role="gridcell" style={largura("a")}>
                            <Paginacao pagina={pagina} aoAndar={aoAndar} />
                        </div>,
                        <CelulaDeValor>{total > 0 && valor(somas.a)}</CelulaDeValor>,
                    )}
                    centro={
                        <div role="gridcell" className="whitespace-nowrap px-2 py-1.5 text-center font-semibold leading-5">
                            {somaDaDiferenca}
                        </div>
                    }
                    direita={montar(
                        "b",
                        <div role="gridcell" className="truncate px-2 py-1.5 leading-5 text-muted-foreground" style={largura("b")}>
                            {total > 0 && (total === 1 ? "soma de 1 nota" : `soma das ${inteiro(total)} notas`)}
                        </div>,
                        <CelulaDeValor>{total > 0 && valor(somas.b)}</CelulaDeValor>,
                    )}
                />
            }
        />
    );
}

export function NomeDoLado({ nome, bases }: { nome: string; bases: ReactNode }) {
    return (
        <>
            <span className="titulo block text-[17px] leading-6">{nome}</span>
            <span className="block truncate text-[13px] font-normal leading-5 text-muted-foreground [font-stretch:normal]">{bases}</span>
        </>
    );
}

/** O ícone é uma lista da maior para a menor, e não uma seta: o que ordena é o tamanho, sem olhar o sinal. */
function BotaoDeOrdem({ ligada, aoClicar }: { ligada: boolean; aoClicar: () => void }) {
    return (
        <button
            type="button"
            onClick={aoClicar}
            title={ligada ? "Voltar à ordem do arquivo" : "Pôr as maiores diferenças primeiro"}
            className={cn(
                "flex min-h-7 items-center gap-1.5 rounded px-2 -outline-offset-2 hover:bg-muted hover:text-foreground",
                ligada ? "font-semibold" : "text-muted-foreground",
            )}
        >
            Diferença
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5 fill-none stroke-current stroke-[2.5]" strokeLinecap="round">
                <path d="M4 6h16M4 12h10M4 18h4" />
            </svg>
        </button>
    );
}

/** Número só onde houve comparação: em Não encontrado e Não avaliado ele pareceria uma diferença apurada. */
function Espinha({ nota: { situacao, grupo, diferenca: apurada } }: { nota: Nota }) {
    const comparada = situacao === "dif" || situacao === "conc";
    return (
        <div
            role="gridcell"
            className={cn(
                "flex h-full items-center justify-center whitespace-nowrap px-2 leading-5",
                situacao === "dif" && "bg-warning/[.17] font-semibold",
            )}
        >
            {grupo === "Conciliado_Estorno" ? (
                "estorno"
            ) : comparada ? (
                apurada !== null && diferenca(apurada)
            ) : (
                situacao && (
                    <span title={NOME_DA_SITUACAO[situacao]}>
                        <MarcaSituacao situacao={situacao} />
                        <span className="sr-only">{NOME_DA_SITUACAO[situacao]}</span>
                    </span>
                )
            )}
        </div>
    );
}
