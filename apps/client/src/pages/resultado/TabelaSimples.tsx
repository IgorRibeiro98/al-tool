import type { ComponentPropsWithoutRef } from "react";
import { MarcaSituacao } from "@/components/razonete/Situacao";
import { inteiro, valor } from "@/lib/formato";
import { cn } from "@/lib/utils";
import { APOIO, CelulaDeTexto, CelulaDeValor, CelulaVazia, Titulo } from "./celulas";
import { nomeDoGrupo } from "./filtros";
import { Grade } from "./Grade";
import {
    LARGURA_DA_MARCA,
    larguraDeNumero,
    largurasDasColunas,
    letrasDoValor,
    linhasDoLado,
    temValor,
    vaoDoTexto,
} from "./medidas";
import { Paginacao } from "./Paginacao";
import type { TabelaProps } from "./TabelaNotas";

/** Por dentro, para a linha continuar com 32px. */
const FIO = "shadow-[inset_0_-1px_0_hsl(var(--border))]";

/** Rodada que não comparou as bases: sem espinha, uma base por vez. */
export function TabelaSimples({ pagina, pedido, atual, colunas: dosLados, aoAndar, vazio, ...grade }: TabelaProps) {
    const { data: notas, total } = pagina;
    const lado = pedido.lado ?? "a";
    const colunas = dosLados[lado];
    const comValor = temValor(pagina, lado);
    const marca = `${LARGURA_DA_MARCA}px`;
    const fixas = comValor ? [larguraDeNumero(letrasDoValor(pagina, lado)), marca] : [marca];
    const template = [...largurasDasColunas(colunas, linhasDoLado(notas, lado), fixas), ...fixas].join(" ");
    const vao = vaoDoTexto(colunas);

    return (
        <Grade
            {...grade}
            rotulo="Notas"
            quantas={notas.length}
            total={total}
            antes={(pagina.page - 1) * pagina.pageSize}
            titulos={1}
            cabecalho={
                <Linha aria-rowindex={1} colunas={template} className={cn("min-h-7 items-end", FIO)}>
                    {colunas.length === 0 && <div role="columnheader" />}
                    {colunas.map((c) => (
                        <Titulo key={c.nome} texto={c.titulo} lado={lado} numero={c.monetaria} />
                    ))}
                    {comValor && <Titulo texto="Valor" lado={lado} numero />}
                    <Titulo texto="Marca da rodada" lado={lado} />
                </Linha>
            }
            linha={(i, { className, ...selecao }) => {
                const nota = notas[i];
                const v = lado === "a" ? nota.valorA : nota.valorB;
                return (
                    <Linha key={nota.id} {...selecao} colunas={template} className={cn(FIO, className)}>
                        {colunas.length === 0 && <CelulaDeTexto />}
                        {colunas.map((c) => (
                            <CelulaDeTexto key={c.nome} coluna={c} valor={nota[lado]?.[c.nome]} />
                        ))}
                        {comValor && <CelulaDeValor>{nota.grupo === "Valor ilegível" ? "ilegível" : valor(v)}</CelulaDeValor>}
                        <div role="gridcell" className="flex items-center gap-1.5 whitespace-nowrap px-2 leading-5">
                            {nota.situacao && <MarcaSituacao situacao={nota.situacao} />}
                            <span className={nota.grupo ? undefined : APOIO}>{nomeDoGrupo(nota.grupo)}</span>
                        </div>
                    </Linha>
                );
            }}
            vazio={
                <Linha aria-rowindex={2} colunas="1fr">
                    <CelulaVazia {...vazio} colunas={vao + fixas.length} />
                </Linha>
            }
            rodape={(linha) => (
                <Linha {...linha} colunas={template} className="border-t border-foreground">
                    <div role="gridcell" aria-colspan={vao} style={{ gridColumn: `span ${vao}` }}>
                        <Paginacao pagina={pagina} atual={atual} vazio={vazio.texto} aoAndar={aoAndar} />
                    </div>
                    {comValor && <CelulaDeValor>{total > 0 && valor(pagina.somas[lado])}</CelulaDeValor>}
                    <div role="gridcell" className="truncate px-2 py-1.5 leading-5 text-muted-foreground">
                        {comValor && total > 0 && (total === 1 ? "soma de 1 linha" : `soma das ${inteiro(total)} linhas`)}
                    </div>
                </Linha>
            )}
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
