import { TriangleAlert } from "lucide-react";
import { forwardRef, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Campo } from "@/components/razonete/Campo";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ELO } from "@/components/razonete/estilo";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { NOME_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { OutrosNomes } from "./OutrosNomes";
import { nomesDaColuna } from "./textos";
import type { LadoDaRegra } from "./useLadoDaRegra";

/** 190px na espinha. Com o texto ampliado ela cresce até um terço: o resto é dos campos. */
const COLUNAS = "minmax(0,1fr) min(11.875rem,33%) minmax(0,1fr)";

/** A regra na conta em T: as linhas são `LinhaCampo`. */
export function RegraNoT({ children }: { children: ReactNode }) {
    return (
        <div className="mx-5">
            <RazoneteCabecalho
                semTabela
                colunas={COLUNAS}
                className="[&>*]:px-3"
                esquerda={<h2 className="titulo">Contábil</h2>}
                direita={<h2 className="titulo">Fiscal</h2>}
            />
            {children}
        </div>
    );
}

/** O nome do campo na espinha, e de cada lado o que se escolhe nele. */
export function LinhaCampo({ nome, detalhe, a, b }: { nome?: string; detalhe?: ReactNode; a?: ReactNode; b?: ReactNode }) {
    return (
        <RazoneteLinha
            semTabela
            colunas={COLUNAS}
            className="leading-5 [&>*]:px-3 [&>*]:py-2.5"
            esquerda={a}
            centro={
                <div className="text-center [overflow-wrap:anywhere]">
                    {nome && <p className="font-[650]">{nome}</p>}
                    {detalhe && <div className="text-[13px] text-muted-foreground">{detalhe}</div>}
                </div>
            }
            direita={b}
        />
    );
}

/** Por que um lado da regra fica vazio. */
export const LadoSemUso = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

/** O que vem de `ligar`, em `useFormulario`. */
type Ligado<E> = { refCampo?: (elemento: E | null) => void; erro?: string };

/** O nome da linha mais o lado: "Valor, contábil". */
const comLado = (nome: string, lado: Lado) => `${nome}, ${NOME_DO_LADO[lado]}`;

type SeletorBaseProps = Ligado<HTMLButtonElement> & { nome: string; lado: LadoDaRegra; aoEscolher: (id: number) => void; recado?: ReactNode };

/** De qual base vêm as colunas da regra. Só entram as já lidas, do lado dela. */
export function SeletorBase({ nome, lado, aoEscolher, recado, ...ligado }: SeletorBaseProps) {
    const semNenhuma = lado.opcoesDeBase?.length === 0;
    return (
        <CampoDeEscolha
            {...ligado}
            rotuloNaEspinha
            rotulo={comLado(nome, lado.lado)}
            valor={lado.baseId == null ? "" : String(lado.baseId)}
            opcoes={lado.opcoesDeBase ?? []}
            aoEscolher={(id) => aoEscolher(Number(id))}
            convite={lado.basesChegando ? "Carregando" : "Escolha a base"}
            sumiu={lado.nomeDaBase}
            desabilitado={!lado.opcoesDeBase?.length}
            falha={lado.falha}
            recado={
                semNenhuma ? (
                    <p>
                        Nenhuma base {NOME_DO_LADO[lado.lado]} foi lida ainda.{" "}
                        <Link to="/bases" className={cn(ELO, "inline-flex min-h-7 items-center")}>
                            Ir para Bases
                        </Link>
                    </p>
                ) : (
                    recado
                )
            }
        />
    );
}

type SeletorColunaProps = Ligado<HTMLButtonElement> & {
    nome: string;
    lado: LadoDaRegra;
    valor: string;
    aoEscolher: (coluna: string) => void;
    /** As que não se oferecem, por já estarem em outra linha. A escolhida nunca sai. */
    fora?: Set<string>;
    /** Os outros nomes que a regra guarda, de todas as colunas dela. */
    outrosNomes?: OutroNome[];
    /** Leva o foco ao campo da base destas colunas. */
    focarBase?: () => void;
    recado?: ReactNode;
};

/** Uma coluna da base escolhida. A que a base não tem continua à vista, até a pessoa escolher outra. */
export function SeletorColuna({ nome, lado, valor, aoEscolher, fora, outrosNomes, focarBase, recado, refCampo, ...ligado }: SeletorColunaProps) {
    const campo = useRef<HTMLButtonElement | null>(null);
    const temOutros = nomesDaColuna(outrosNomes, lado.lado, valor).length > 0;
    return (
        <CampoDeEscolha
            {...ligado}
            rotuloNaEspinha
            rotulo={comLado(nome, lado.lado)}
            valor={valor}
            opcoes={fora ? lado.opcoesDeColuna.filter((o) => o.valor === valor || !fora.has(o.valor)) : lado.opcoesDeColuna}
            aoEscolher={aoEscolher}
            convite={lado.baseId == null ? "Escolha a base antes" : lado.colunasChegando ? "Carregando" : "Escolha a coluna"}
            refCampo={(elemento) => {
                campo.current = elemento;
                refCampo?.(elemento);
            }}
            recado={
                temOutros ? (
                    <>
                        {recado}
                        <OutrosNomes nomes={outrosNomes} lado={lado} coluna={valor} focarCampo={() => campo.current?.focus()} focarBase={focarBase} />
                    </>
                ) : (
                    recado
                )
            }
            sumiu={lado.nomeDaColuna(valor)}
            desabilitado={lado.opcoesDeColuna.length === 0}
        />
    );
}

type TextoDaRegraProps = Ligado<HTMLInputElement> & { nome: string; lado: Lado; valor: string; aoMudar: (texto: string) => void };

/** Um texto que a regra procura na planilha. */
export const TextoDaRegra = ({ nome, lado, ...campo }: TextoDaRegraProps) => <Campo {...campo} rotuloNaEspinha rotulo={comLado(nome, lado)} />;

/** Algo a saber sobre um campo, que não impede de salvar. */
export const Aviso = ({ children }: { children: ReactNode }) => (
    <>
        <TriangleAlert aria-hidden="true" className="mr-1.5 inline size-4 align-text-bottom text-marca-aviso" />
        {children}
    </>
);

/** Um botão que é só o texto, como "Adicionar chave". */
export const Acao = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button">>(({ className, ...props }, ref) => (
    <button ref={ref} type="button" {...props} className={cn(ELO, "min-h-7 px-1", className)} />
));
Acao.displayName = "Acao";
