import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ELO } from "@/components/razonete/estilo";
import { LADOS, NOME_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { Problema } from "../conciliacoes/Problema";
import type { ChaveCadastrada } from "../regras/chavesCadastradas";
import { nomeDoPar } from "../regras/chavesDaRegra";
import { AcoesDaLinha } from "../regras/LinhaDaChave";
import { enderecoDaRegra } from "../regras/tipos";
import { DE_NOVA_ATRIBUICAO } from "../regras/volta";
import { colunasDoPar, comparacao, porQueNaoServe, usaAsMesmas, type Existentes, type Titulo } from "./escolhaDaCopia";

/** As colunas que se comparam, uma metade para cada lado, como na conta. */
function ColunasDosLados({ par, titulo }: { par: ChaveCadastrada; titulo: Titulo }) {
    return (
        <span className="mt-0.5 grid grid-cols-2 text-[13px] leading-5 [overflow-wrap:anywhere]">
            {LADOS.map((lado) => (
                <span key={lado} className={lado === "a" ? "pr-3" : "border-l-2 border-foreground pl-3"}>
                    <span className="sr-only">{NOME_DO_LADO[lado]}: </span>
                    {colunasDoPar(par)[lado].map((c) => titulo(lado, c) ?? "Carregando").join(", ") || "sem colunas"}{" "}
                </span>
            ))}
        </span>
    );
}

/** Uma chave como estava quando entrou na lista. */
export type ChaveVista = { nome: string; colunas: Record<Lado, string[]> };

type ChavesDaCopiaProps = {
    pares: ChaveCadastrada[];
    escolhidas: number[];
    vistas: ReadonlyMap<number, ChaveVista>;
    /** A que está aí entrou por ser a única que serve. */
    sozinha: boolean;
    existentes: Existentes;
    titulo: Titulo;
    problema?: string;
    aoMudar: (chaves: number[]) => void;
};

type Acao = "subir" | "descer" | "remover";

/** Por quais colunas uma linha acha o par: as chaves cadastradas em Regras, na ordem em que valem. */
export function ChavesDaCopia({ pares, escolhidas, vistas, sozinha, existentes, titulo, problema, aoMudar }: ChavesDaCopiaProps) {
    const motivo = (par: ChaveCadastrada) => porQueNaoServe(par, existentes, titulo);
    const porNome = (x: ChaveCadastrada, y: ChaveCadastrada) => nomeDoPar(x).localeCompare(nomeDoPar(y), "pt-BR", { numeric: true });
    const restantes = pares.filter((p) => !escolhidas.includes(p.id)).sort((x, y) => Number(!!motivo(x)) - Number(!!motivo(y)) || porNome(x, y));
    const nenhumaServe = pares.length > 0 && pares.every(motivo);

    // Quem move ou remove pelo teclado continua na lista: o botão usado pode sumir.
    const botoes = useRef(new Map<string, HTMLElement>());
    const adicionar = useRef<HTMLButtonElement>(null);
    const focar = useRef<{ chave: number; acoes: Acao[] } | "adicionar" | null>(null);
    useEffect(() => {
        const alvo = focar.current;
        if (!alvo) return;
        focar.current = null;
        if (alvo === "adicionar") return adicionar.current?.focus();
        alvo.acoes.map((acao) => botoes.current.get(`${alvo.chave}-${acao}`)).find(Boolean)?.focus();
    }, [escolhidas]);
    const refDe = (chave: number) => (acao: Acao) => (elemento: HTMLElement | null) => {
        if (elemento) botoes.current.set(`${chave}-${acao}`, elemento);
        else botoes.current.delete(`${chave}-${acao}`);
    };

    const mover = (lugar: number, passo: -1 | 1) => {
        const nova = [...escolhidas];
        [nova[lugar], nova[lugar + passo]] = [nova[lugar + passo], nova[lugar]];
        focar.current = { chave: escolhidas[lugar], acoes: passo < 0 ? ["subir", "descer"] : ["descer", "subir"] };
        aoMudar(nova);
    };
    const remover = (lugar: number) => {
        const nova = escolhidas.filter((_, i) => i !== lugar);
        const vizinha = nova[Math.min(lugar, nova.length - 1)];
        focar.current = vizinha == null ? "adicionar" : { chave: vizinha, acoes: ["remover"] };
        aoMudar(nova);
    };

    return (
        <div>
            {escolhidas.length > 0 && (
                <ol className="space-y-2">
                    {escolhidas.map((id, i) => {
                        const par = pares.find((p) => p.id === id);
                        const vista = vistas.get(id);
                        const nome = par ? nomeDoPar(par) : (vista?.nome ?? "Chave excluída");
                        const naoServe = par ? motivo(par) : "Ela foi excluída";
                        return (
                            <li key={id} data-chave="" data-problema={naoServe ? "" : undefined} className="border-b pb-1.5">
                                <h4 className="font-semibold leading-5 [overflow-wrap:anywhere]">{`${i + 1}ª ${nome}`}</h4>
                                {par && <ColunasDosLados par={par} titulo={titulo} />}
                                {par && vista && !usaAsMesmas(colunasDoPar(par), vista.colunas) && (
                                    <p className="mt-1 text-[13px] font-semibold leading-5 [overflow-wrap:anywhere]">Mudou em Regras. Antes comparava {comparacao(vista.colunas, titulo)}.</p>
                                )}
                                {naoServe && (
                                    <Problema className="mt-1">
                                        {naoServe}. Remova
                                        {par && (
                                            <>
                                                {" ou "}
                                                <Link to={enderecoDaRegra("chaves", id)} state={DE_NOVA_ATRIBUICAO} className={ELO}>
                                                    corrija a chave
                                                </Link>
                                            </>
                                        )}
                                        .
                                    </Problema>
                                )}
                                <AcoesDaLinha
                                    className="-ml-1"
                                    oQue={nome}
                                    lugar={i + 1}
                                    quantas={escolhidas.length}
                                    refDe={refDe(id)}
                                    aoMover={(passo) => mover(i, passo)}
                                    aoRemover={() => remover(i)}
                                />
                            </li>
                        );
                    })}
                </ol>
            )}
            {sozinha && <p className="mt-1.5 text-[13px] leading-5">Entrou por ser a única que serve às duas bases.</p>}
            {escolhidas.length > 1 && <p className="mt-1.5 text-[13px] leading-5">Cada linha usa a primeira que achar par.</p>}
            <div data-problema={problema && ""}>
                {pares.length === 0 && <p className="mt-1 leading-5">Nenhuma chave cadastrada ainda.</p>}
                {nenhumaServe && escolhidas.length === 0 && <p className="mt-1 leading-5">Nenhuma das chaves serve a estas bases.</p>}
                <div className="mt-1 flex flex-wrap items-center gap-x-4">
                    {restantes.length > 0 && (
                        <CampoDeEscolha
                            comoElo
                            rotuloNaEspinha
                            rotulo="Adicionar chave"
                            className="-ml-1"
                            valor=""
                            convite="Adicionar chave"
                            refCampo={adicionar}
                            opcoes={restantes.map((par) => ({
                                valor: String(par.id),
                                texto: nomeDoPar(par),
                                detalhe: motivo(par) ?? <ColunasDosLados par={par} titulo={titulo} />,
                            }))}
                            aoEscolher={(id) => aoMudar([...escolhidas, Number(id)])}
                            erro={problema}
                        />
                    )}
                    {(pares.length === 0 || nenhumaServe) && (
                        <Link to={enderecoDaRegra("chaves", "nova")} state={DE_NOVA_ATRIBUICAO} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                            Criar chave
                        </Link>
                    )}
                </div>
                {problema && restantes.length === 0 && <p className="mt-1 text-[13px] leading-5">{problema}</p>}
            </div>
        </div>
    );
}
