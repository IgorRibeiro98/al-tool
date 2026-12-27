import { ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { Opcao } from "@/components/razonete/Opcao";
import { buttonVariants } from "@/components/ui/button";
import { ETAPAS } from "@/lib/etapas";
import { cn } from "@/lib/utils";
import { enderecoDaRegra } from "../regras/tipos";
import { DE_NOVA_CONCILIACAO } from "../regras/volta";
import { ativas, nomeDaRegra, type Escolha, type Regras } from "./escolhaInicial";
import { EscolhaDeRegra } from "./EscolhaDeRegra";
import { useGravandoNomes } from "./gravandoNomes";
import { Problema } from "./Problema";
import { PASSOS, type Problemas } from "./textosDaNova";

/** Para montar a regra de conciliação pelos dados das bases marcadas. */
export type Convite = {
    /** Não há regra, ou a escolhida não é destas bases. */
    destaque: boolean;
    travado: boolean;
    aoAceitar: () => void;
};

type RegrasDaNovaProps = {
    regras: Regras;
    escolha: Escolha;
    /** As etapas em que a regra da última conciliação deu lugar a uma que serve para as bases. */
    porServir: EtapaConciliacao[];
    aoMudar: (campos: Partial<Escolha>) => void;
    problemas: Problemas;
    /** Nulo sem uma base lida em cada lado. */
    convite: Convite | null;
    /** A regra de conciliação escolhida acabou de ser montada pelos dados. */
    montada: boolean;
};

/** O que fazer com as bases e com qual regra. */
export function RegrasDaNova({ regras, escolha, porServir, aoMudar, problemas, convite, montada }: RegrasDaNovaProps) {
    const id = useId();
    const travada = useGravandoNomes();
    const marcar = (etapa: EtapaConciliacao, sim: boolean) =>
        aoMudar({ etapas: ETAPAS.map((x) => x.id).filter((e) => (e === etapa ? sim : escolha.etapas.includes(e))) });
    return (
        <div data-problema={problemas.etapas && ""} className="space-y-2">
            {problemas.etapas && <Problema className="px-2.5 font-semibold">{problemas.etapas}</Problema>}
            {PASSOS.map(({ id: etapa, nome, detalhe, regra }) => {
                const opcoes = ativas(regras, etapa);
                const marcada = escolha.etapas.includes(etapa);
                const problema = problemas[etapa];
                const serviu = marcada && porServir.includes(etapa) ? opcoes.find((r) => r.id === escolha[etapa]) : undefined;
                const doPasso = `${id}-${etapa}`;
                const vazia = opcoes.length === 0;
                const daMontada = etapa === "conciliacao" && marcada && montada ? opcoes.find((r) => r.id === escolha[etapa]) : undefined;
                const recado = daMontada ? "Regra salva e escolhida" : serviu && "Todas as colunas desta regra existem nestas bases";
                const oferta = etapa === "conciliacao" && (vazia || marcada) ? convite : null;
                return (
                    <div key={etapa}>
                        <Opcao
                            nome={nome}
                            detalhe={detalhe}
                            marcada={marcada}
                            aoMudar={(sim) => marcar(etapa, sim)}
                            desabilitada={vazia}
                            travada={travada}
                            explicadaPor={vazia ? `${doPasso}-motivo` : undefined}
                        />
                        <div className="pl-9 pr-2.5 pt-0.5">
                            {!vazia && (
                                <div data-problema={problema && ""}>
                                    <span id={`${doPasso}-rotulo`} className="mb-0.5 block text-[13px] leading-5 text-muted-foreground">
                                        Regra de {regra}
                                    </span>
                                    <EscolhaDeRegra
                                        rotulo={`${doPasso}-rotulo`}
                                        regras={opcoes}
                                        escolhida={escolha[etapa]}
                                        aoEscolher={(nova) => aoMudar({ [etapa]: nova })}
                                        desabilitada={!marcada}
                                        erro={problema && `${doPasso}-erro`}
                                    />
                                    {/* Sempre na tela, como em `NomesConferidos`. O nome é para quem não vê a regra trocar. */}
                                    <p id={`${doPasso}-recado`} role="status" className={cn("text-pretty text-[13px] leading-5", recado && "mt-1")}>
                                        {recado && (
                                            <>
                                                <span className="sr-only">{nomeDaRegra((daMontada ?? serviu)!)}. </span>
                                                <span>{recado}</span>
                                            </>
                                        )}
                                    </p>
                                    {problema && (
                                        <Problema id={`${doPasso}-erro`} className="mt-1.5 font-semibold">
                                            {problema}
                                        </Problema>
                                    )}
                                </div>
                            )}
                            {/* Um lugar só, com regra ou sem: o botão que abriu o painel recebe o foco de volta. */}
                            {(vazia || oferta) && (
                                <div className="flex flex-wrap items-center gap-x-3 text-[13px] leading-5">
                                    {vazia && (
                                        <span id={`${doPasso}-motivo`} className={cn(oferta && "basis-full")}>
                                            {regras[etapa].length > 0 ? `Nenhuma regra de ${regra} está ativa.` : `Ainda não há regra de ${regra}.`}
                                        </span>
                                    )}
                                    {oferta && (
                                        <button
                                            type="button"
                                            aria-disabled={oferta.travado || undefined}
                                            // Com o painel aberto, o leitor não anuncia o recado: diz ao devolver o foco.
                                            aria-describedby={daMontada && `${doPasso}-recado`}
                                            onClick={() => !oferta.travado && oferta.aoAceitar()}
                                            className={cn(
                                                oferta.destaque ? cn(buttonVariants({ size: "sm" }), "my-1") : cn(ELO, "inline-flex min-h-7 items-center"),
                                                "aria-disabled:cursor-default aria-disabled:opacity-50",
                                            )}
                                        >
                                            {oferta.destaque ? "Montar regra pelos dados" : "Montar outra pelos dados"}
                                        </button>
                                    )}
                                    {vazia && (
                                        <Link to={enderecoDaRegra(etapa, "nova")} state={DE_NOVA_CONCILIACAO} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                                            Criar regra de {regra}
                                        </Link>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                );
            })}
            {escolha.etapas.includes("conciliacao") && (
                <Mapeamento mapeamentos={ativas(regras, "mapeamento")} escolhido={escolha.mapeamento} aoEscolher={(mapeamento) => aoMudar({ mapeamento })} />
            )}
        </div>
    );
}

type MapeamentoProps = { mapeamentos: ReturnType<typeof ativas>; escolhido?: number; aoEscolher: (id?: number) => void };

/** Quais colunas ficam lado a lado no Comparativo. Quase ninguém muda, por isso vem recolhido. */
function Mapeamento({ mapeamentos, escolhido, aoEscolher }: MapeamentoProps) {
    const id = useId();
    const [aberto, setAberto] = useState(false);
    const atual = mapeamentos.find((m) => m.id === escolhido);
    // É o último da coluna: em janela baixa, o campo abriria abaixo do que está à vista.
    const campo = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (aberto) campo.current?.scrollIntoView({ block: "nearest" });
    }, [aberto]);
    return (
        <div>
            <button
                type="button"
                aria-expanded={aberto}
                aria-controls={aberto ? `${id}-campo` : undefined}
                onClick={() => setAberto(!aberto)}
                className="flex w-full gap-2.5 rounded-md p-2.5 text-left leading-5 hover:bg-muted"
            >
                <ChevronRight
                    aria-hidden="true"
                    className={cn("mt-0.5 size-4 shrink-0 transition-transform duration-120 motion-reduce:transition-none", aberto && "rotate-90")}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span id={`${id}-rotulo`} className="block font-semibold">
                        Mapeamento do Comparativo
                    </span>{" "}
                    <span className="block text-[13px]">{atual ? nomeDaRegra(atual) : "Nenhum"}</span>
                </span>
            </button>
            {aberto && (
                <div ref={campo} id={`${id}-campo`} className="scroll-mb-3 pl-9 pr-2.5 pt-1">
                    {mapeamentos.length > 0 ? (
                        <EscolhaDeRegra rotulo={`${id}-rotulo`} regras={mapeamentos} escolhida={escolhido} aoEscolher={aoEscolher} opcional />
                    ) : (
                        <p className="text-[13px] leading-5">
                            Ainda não há mapeamento.{" "}
                            <Link to={enderecoDaRegra("mapeamento", "nova")} state={DE_NOVA_CONCILIACAO} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                                Criar mapeamento
                            </Link>
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
