import type { ComponentPropsWithoutRef } from "react";
import { MarcaSituacao } from "@/components/razonete/Situacao";
import { inteiro, valor } from "@/lib/formato";
import { cn } from "@/lib/utils";
import { APOIO, CelulaDeTexto, CelulaDeValor, CelulaVazia, Titulo } from "./celulas";
import { nomeDoGrupo } from "./filtros";
import { Grade } from "./Grade";
import { colunasPedidas, larguraDeNumero, largurasDasColunas, letrasDosNumeros } from "./medidas";
import { Paginacao } from "./Paginacao";
import type { TabelaProps } from "./TabelaNotas";

const DA_MARCA = "10.5rem";
/** Por dentro, para a linha continuar com 32px. */
const FIO = "shadow-[inset_0_-1px_0_hsl(var(--border))]";

/** Rodada que não comparou as bases: sem espinha, uma base por vez. */
export function TabelaSimples({ pagina, pedido, aoAndar, vazio, ...grade }: TabelaProps) {
    const { data: notas, total } = pagina;
    const lado = pedido.lado ?? "a";
    const nomeDoLado = lado === "a" ? "contábil" : "fiscal";
    const colunas = colunasPedidas(pagina.colunas[lado], lado === "a" ? pedido.colunasA : pedido.colunasB);
    const valores = notas.map((n) => (lado === "a" ? n.valorA : n.valorB));
    // Separar canceladas não lê valor nenhum da fiscal.
    const temValor = lado === "a" || valores.some((v) => v !== null);
    const soma = valor(pagina.somas[lado]);
    const doValor = larguraDeNumero(letrasDosNumeros([soma, ...valores.map(valor)]));
    const fixas = temValor ? [doValor, DA_MARCA] : [DA_MARCA];
    const larguras = largurasDasColunas(colunas, notas.map((n) => n[lado]), fixas);
    const template = [...larguras, ...fixas].join(" ");

    return (
        <Grade
            {...grade}
            rotulo="Notas"
            quantas={notas.length}
            cabecalho={
                <Linha colunas={template} className={cn("min-h-7 items-end", FIO)}>
                    {colunas.length === 0 && <span />}
                    {colunas.map((c) => (
                        <Titulo key={c.nome} texto={c.titulo} lado={nomeDoLado} numero={c.monetaria} />
                    ))}
                    {temValor && <Titulo texto="Valor" lado={nomeDoLado} numero />}
                    <Titulo texto="Marca da rodada" lado={nomeDoLado} />
                </Linha>
            }
            linha={(i, { className, ...selecao }) => {
                const nota = notas[i];
                return (
                    <Linha key={nota.id} {...selecao} colunas={template} className={cn(FIO, className)}>
                        {colunas.length === 0 && <span />}
                        {colunas.map((c) => (
                            <CelulaDeTexto key={c.nome} coluna={c} valor={nota[lado]?.[c.nome]} />
                        ))}
                        {temValor && (
                            <CelulaDeValor>{nota.grupo === "Valor ilegível" ? "ilegível" : valor(valores[i])}</CelulaDeValor>
                        )}
                        <div role="gridcell" className="flex items-center gap-1.5 whitespace-nowrap px-2 leading-5">
                            {nota.situacao && <MarcaSituacao situacao={nota.situacao} />}
                            <span className={nota.grupo ? undefined : APOIO}>{nomeDoGrupo(nota.grupo)}</span>
                        </div>
                    </Linha>
                );
            }}
            vazio={
                <Linha colunas="1fr">
                    <CelulaVazia>{vazio}</CelulaVazia>
                </Linha>
            }
            rodape={
                <Linha colunas={template} className="border-t border-foreground">
                    <div role="gridcell" style={{ gridColumn: `span ${larguras.length}` }}>
                        <Paginacao pagina={pagina} aoAndar={aoAndar} />
                    </div>
                    {temValor && <CelulaDeValor>{total > 0 && soma}</CelulaDeValor>}
                    <div role="gridcell" className="truncate px-2 py-1.5 leading-5 text-muted-foreground">
                        {temValor && total > 0 && (total === 1 ? "soma de 1 linha" : `soma das ${inteiro(total)} linhas`)}
                    </div>
                </Linha>
            }
        />
    );
}

function Linha({ colunas, className, ...props }: ComponentPropsWithoutRef<"div"> & { colunas: string }) {
    return (
        <div
            {...props}
            role="row"
            className={cn("grid min-h-8 text-sm [&>*]:min-w-0", className)}
            style={{ gridTemplateColumns: colunas }}
        />
    );
}
