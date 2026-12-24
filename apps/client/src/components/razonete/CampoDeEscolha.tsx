import { useId, type ReactNode, type Ref } from "react";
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
    opcoes: Array<{ valor: string; texto: string }>;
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
    /** As opções não carregaram. */
    falha?: { mensagem: string; aoTentar: () => void };
    className?: string;
};

/** Como o `Campo`, com uma lista no lugar do texto. */
export function CampoDeEscolha(props: CampoDeEscolhaProps) {
    const { rotulo, rotuloNaEspinha, valor, opcoes, aoEscolher, nenhum, convite, sumiu, desabilitado, refCampo, recado, erro, falha, className } = props;
    const id = useId();
    const escolhida = opcoes.find((o) => o.valor === valor);
    const explicado = [recado && `${id}-recado`, falha && `${id}-falha`, erro && `${id}-erro`].filter(Boolean).join(" ");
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
                        // O texto quebra em vez de ser cortado: o período, no fim, é o que separa bases de mesmo nome.
                        className={cn(
                            "h-auto min-h-9 py-1.5 text-left leading-5 [overflow-wrap:anywhere] aria-[invalid=true]:border-marca-erro [&>span]:line-clamp-none",
                            !rotuloNaEspinha && "mt-1.5",
                        )}
                        aria-describedby={explicado || undefined}
                        aria-invalid={erro ? true : undefined}
                    >
                        <SelectValue placeholder={valor ? sumiu : convite} />
                    </SelectTrigger>
                    <SelectContent className="max-w-[min(28rem,90vw)] [overflow-wrap:anywhere]">
                        {nenhum && <SelectItem value={NENHUM}>{nenhum}</SelectItem>}
                        {opcoes.map((o) => (
                            <SelectItem key={o.valor} value={chave(o.valor)}>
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
