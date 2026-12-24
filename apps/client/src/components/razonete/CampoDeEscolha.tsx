import { useId, useState, type ReactNode, type Ref } from "react";
import { ELO } from "@/components/razonete/estilo";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const NENHUM = "nenhum";
/** Uma opção pode ter o nome que quiser, até "nenhum". */
const chave = (valor: string) => `opcao ${valor}`;

type CampoDeEscolhaProps = {
    rotulo: string;
    /** Como no `Campo`. */
    rotuloNaEspinha?: boolean;
    /** "": nenhum. */
    valor: string;
    /** `desabilitada`: aparece, com o motivo no `detalhe`, mas não dá para escolher. */
    opcoes: Array<{ valor: string; texto: string; detalhe?: ReactNode; desabilitada?: boolean }>;
    aoEscolher: (valor: string) => void;
    /** O texto da opção de ficar sem, se ela existe. */
    nenhum?: string;
    /** Enquanto nada foi escolhido. */
    convite?: string;
    /** No lugar da escolhida que não está mais entre as opções. */
    sumiu?: string;
    desabilitado?: boolean;
    refCampo?: Ref<HTMLButtonElement>;
    recado?: ReactNode;
    erro?: string;
    /** Há algo errado com a escolha, dito em outro lugar: o `id` do texto. */
    erradoPor?: string;
    /** O que foi escolhido aparece como um elo, sem a moldura de campo. */
    comoElo?: boolean;
    /** As opções não carregaram. */
    falha?: { mensagem: string; aoTentar: () => void };
    className?: string;
};

/** Como o `Campo`, com uma lista no lugar do texto. */
export function CampoDeEscolha(props: CampoDeEscolhaProps) {
    const { rotulo, rotuloNaEspinha, valor, opcoes, aoEscolher, nenhum, convite, sumiu, desabilitado, refCampo, recado, erro, erradoPor, comoElo, falha, className } = props;
    const id = useId();
    const escolhida = opcoes.find((o) => o.valor === valor);
    const explicado = [recado && `${id}-recado`, falha && `${id}-falha`, erro && `${id}-erro`, erradoPor].filter(Boolean).join(" ");
    // Numa tela com cem destes, montar as opções de todos levaria segundos: só as de quem recebe o foco ou é aberto.
    const [usado, setUsado] = useState(false);
    // Abrir é daqui, e não do Radix, para as opções entrarem junto com a lista: ele a mede assim que ela aparece, e vazia
    // ela ficaria espremida no canto em que coube.
    const [aberto, setAberto] = useState(false);
    return (
        <>
            <div className={cn("min-w-0", !rotuloNaEspinha && "mt-3", className)}>
                {!rotuloNaEspinha && (
                    <label htmlFor={id} className="font-semibold leading-5">
                        {rotulo}
                    </label>
                )}
                <Select
                    disabled={desabilitado}
                    open={aberto}
                    onOpenChange={(abrir) => {
                        setAberto(abrir);
                        setUsado(true);
                    }}
                    value={escolhida ? chave(valor) : !valor && nenhum ? NENHUM : ""}
                    onValueChange={(nova) => {
                        // Dentro de um `form`, o Radix manda "" sozinho quando as opções chegam depois do valor.
                        const escolha = nova === NENHUM ? "" : opcoes.find((o) => chave(o.valor) === nova)?.valor;
                        if (escolha != null) aoEscolher(escolha);
                    }}
                >
                    <SelectTrigger
                        ref={refCampo}
                        id={id}
                        aria-label={rotuloNaEspinha ? rotulo : undefined}
                        onFocus={() => setUsado(true)}
                        // O texto quebra em vez de ser cortado: o período, no fim, é o que separa bases de mesmo nome.
                        className={cn(
                            "h-auto min-h-9 py-1.5 text-left leading-5 [overflow-wrap:anywhere] aria-[invalid=true]:border-marca-erro [&>span]:line-clamp-none",
                            !rotuloNaEspinha && "mt-1.5",
                            comoElo && cn(ELO, "inline-flex min-h-7 w-auto max-w-full justify-center border-0 bg-transparent px-1 py-1 text-center disabled:opacity-100 aria-[invalid=true]:decoration-marca-erro [&>svg]:hidden"),
                        )}
                        aria-describedby={explicado || undefined}
                        aria-invalid={erro || erradoPor ? true : undefined}
                    >
                        <SelectValue placeholder={valor ? sumiu : convite}>{escolhida ? escolhida.texto : nenhum}</SelectValue>
                    </SelectTrigger>
                    <SelectContent className="max-w-[min(28rem,90vw)] [overflow-wrap:anywhere]">
                        {usado && nenhum && <SelectItem value={NENHUM}>{nenhum}</SelectItem>}
                        {usado &&
                            opcoes.map((o) => (
                                <SelectItem
                                    key={o.valor}
                                    value={chave(o.valor)}
                                    detalhe={o.detalhe}
                                    disabled={o.desabilitada}
                                    className="data-[disabled]:opacity-70"
                                >
                                    {o.texto}
                                </SelectItem>
                            ))}
                    </SelectContent>
                </Select>
            </div>
            {(recado || falha || erro) && (
                <div className="order-1 w-full text-[13px] leading-5 [overflow-wrap:anywhere]">
                    {recado && (
                        <div id={`${id}-recado`} className="mt-1">
                            {recado}
                        </div>
                    )}
                    {falha && (
                        <p className="mt-1">
                            <span id={`${id}-falha`}>{falha.mensagem}</span>{" "}
                            <button type="button" onClick={falha.aoTentar} className={cn(ELO, "min-h-7")}>
                                Tentar de novo
                            </button>
                        </p>
                    )}
                    {erro && (
                        <p id={`${id}-erro`} className="mt-1">
                            {erro}
                        </p>
                    )}
                </div>
            )}
        </>
    );
}
