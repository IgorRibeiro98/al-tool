import type { ReactNode } from "react";
import { MarcaSituacao } from "@/components/razonete/Situacao";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { diferenca, inteiro, valor } from "@/lib/formato";
import { semLado, SITUACOES } from "@/lib/situacao";
import { cn } from "@/lib/utils";
import type { Coluna, FiltroNotas, Nota, PaginaDeNotas } from "@/services/notasService";
import { APOIO, CelulaDeTexto, CelulaDeValor, CelulaVazia, Titulo, type Vazio } from "./celulas";
import { LADOS, NOMES_DOS_LADOS, type Lado } from "./filtros";
import { Grade, type GradeProps } from "./Grade";
import {
    ESPINHA_MINIMA,
    larguraDeNumero,
    largurasDasColunas,
    letrasDaEspinha,
    letrasDoValor,
    linhasDoLado,
    somaDaDiferenca,
    vaoDoTexto,
} from "./medidas";
import { Paginacao } from "./Paginacao";

/** O que as duas tabelas do resultado recebem. */
export type TabelaProps = Pick<GradeProps, "lista" | "indice" | "aoSelecionar" | "atualizando"> & {
    pagina: PaginaDeNotas;
    /** O pedido que trouxe a página. Tudo o que descreve as linhas sai dele, e não do endereço. */
    pedido: FiltroNotas;
    /** A página para onde já se foi, mesmo que ela não tenha chegado. */
    atual: number;
    /** As que cabem inteiras, na ordem da tabela. */
    colunas: Record<Lado, Coluna[]>;
    vazio: Vazio;
    aoAndar: (passo: 1 | -1) => void;
};

const NOME_DA_SITUACAO = Object.fromEntries(SITUACOES.map((s) => [s.id, s.nome]));

/** O T: uma nota por linha, contábil à esquerda, fiscal à direita e a diferença na espinha. */
export function TabelaNotas({
    pagina,
    pedido,
    atual,
    colunas,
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
    const doValor = larguraDeNumero(letrasDoValor(pagina));
    // Os dois lados com a mesma largura: a espinha fica no meio, e não muda de lugar com o conteúdo.
    const partes = `minmax(0,1fr) max(${ESPINHA_MINIMA}px,${larguraDeNumero(letrasDaEspinha(pagina, pedido))}) minmax(0,1fr)`;

    const [larguraA, larguraB] = LADOS.map((l) => largurasDasColunas(colunas[l], linhasDoLado(notas, l), [doValor]));
    const larguras = { a: [...larguraA, doValor].join(" "), b: [doValor, ...larguraB].join(" ") };
    const vaos = { a: vaoDoTexto(colunas.a), b: vaoDoTexto(colunas.b) };
    /** Um lado de uma linha: o valor fica sempre encostado na espinha. */
    const montar = (lado: Lado, celulas: ReactNode, celulaDoValor: ReactNode, className?: string) => (
        <div
            className={cn("grid h-full [&>*]:min-w-0", className)}
            style={{ gridTemplateColumns: larguras[lado] }}
        >
            {lado === "b" && celulaDoValor}
            {celulas}
            {lado === "a" && celulaDoValor}
        </div>
    );
    /** Uma célula só, no lugar das de texto. */
    const juntas = (lado: Lado) => ({ role: "gridcell", "aria-colspan": vaos[lado], style: { gridColumn: `span ${vaos[lado]}` } });

    const titulos = (lado: Lado) =>
        montar(
            lado,
            colunas[lado].length > 0 ? (
                colunas[lado].map((c) => <Titulo key={c.nome} texto={c.titulo} lado={lado} numero={c.monetaria} />)
            ) : (
                <div role="columnheader" />
            ),
            <Titulo texto={lado === "b" && pagina.sinalInvertido ? "Valor (sinal invertido)" : "Valor"} lado={lado} numero />,
            "items-end",
        );

    const ladoDaNota = (nota: Nota, lado: Lado) => {
        const [linhas, soma, valores] = lado === "a" ? [nota.linhasA, nota.valorA, nota.a] : [nota.linhasB, nota.valorB, nota.b];
        if (linhas === 0) {
            return (
                <div className="h-full px-2 py-1">
                    <div
                        role="gridcell"
                        aria-colspan={vaos[lado] + 1}
                        className={cn(
                            "flex h-full items-center justify-center rounded border border-dashed border-linha text-[13px] leading-none",
                            APOIO,
                        )}
                    >
                        {semLado(nota.grupo, lado === "a" ? "b" : "a")}
                    </div>
                </div>
            );
        }
        // Sem nenhuma coluna à vista, ainda é preciso dizer que o valor é uma soma.
        const mostradas = colunas[lado].length > 0 ? colunas[lado] : [undefined];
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
            total={total}
            antes={(pagina.page - 1) * pagina.pageSize}
            titulos={2}
            cabecalho={
                <>
                    <RazoneteCabecalho
                        aria-rowindex={1}
                        colunas={partes}
                        vaos={[vaos.a + 1, 1, vaos.b + 1]}
                        className="[&>*]:px-2"
                        esquerda={<NomeDoLado nome={NOMES_DOS_LADOS.a} bases={bases.a} />}
                        direita={
                            <div className="text-right">
                                <NomeDoLado nome={NOMES_DOS_LADOS.b} bases={bases.b} />
                            </div>
                        }
                    />
                    <RazoneteLinha
                        dividida
                        aria-rowindex={2}
                        colunas={partes}
                        className="min-h-7"
                        esquerda={titulos("a")}
                        centro={
                            <div
                                role="columnheader"
                                aria-label="Diferença"
                                aria-sort={!semComparacao && pedido.ordem === "diferenca" ? "descending" : undefined}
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
                        colunas={partes}
                        esquerda={ladoDaNota(nota, "a")}
                        centro={<Espinha nota={nota} />}
                        direita={ladoDaNota(nota, "b")}
                    />
                );
            }}
            vazio={
                <RazoneteLinha
                    dividida
                    aria-rowindex={3}
                    colunas={partes}
                    className="[&>*]:shadow-none"
                    esquerda={<CelulaVazia {...vazio} colunas={vaos.a + vaos.b + 3} />}
                />
            }
            fundo={
                <div aria-hidden="true" className="grid flex-1" style={{ gridTemplateColumns: partes }}>
                    <div className="col-start-2 border-x-2 border-foreground" />
                </div>
            }
            rodape={(linha) => (
                <RazoneteLinha
                    {...linha}
                    dividida
                    colunas={partes}
                    className="border-t border-foreground [&>*]:shadow-none"
                    esquerda={montar(
                        "a",
                        <div {...juntas("a")}>
                            <Paginacao pagina={pagina} atual={atual} vazio={vazio.texto} aoAndar={aoAndar} />
                        </div>,
                        <CelulaDeValor>{total > 0 && valor(somas.a)}</CelulaDeValor>,
                    )}
                    centro={
                        <div role="gridcell" className="whitespace-nowrap px-2 py-1.5 text-center font-semibold leading-5">
                            {somaDaDiferenca(pagina, pedido)}
                        </div>
                    }
                    direita={montar(
                        "b",
                        <div {...juntas("b")} className="truncate px-2 py-1.5 leading-5 text-muted-foreground">
                            {total > 0 && (total === 1 ? "soma de 1 nota" : `soma das ${inteiro(total)} notas`)}
                        </div>,
                        <CelulaDeValor>{total > 0 && valor(somas.b)}</CelulaDeValor>,
                    )}
                />
            )}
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
