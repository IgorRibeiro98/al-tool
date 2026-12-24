import { Plus } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { explicarFalha } from "@/hooks/useNotas";
import { cn } from "@/lib/utils";
import { comGenero, enderecoDaRegra, TIPOS, type Tipo } from "./tipos";
import { itensDaLista, useTodasAsRegras } from "./useRegras";
import { paraOutraRegra } from "./volta";

const MARCADA = "aria-[current]:bg-primary/[.14] aria-[current]:hover:bg-primary/[.14]";

/** As regras de todos os tipos, ao lado da que está aberta. `aberta`: o que o endereço diz depois do tipo. */
export function ListaDeRegras({ tipo, aberta }: { tipo?: Tipo; aberta?: string }) {
    const listas = useTodasAsRegras();
    const nav = useRef<HTMLElement>(null);
    const chegou = listas.every((l) => !l.isPending);

    // A que está aberta tem de estar à vista, também com muitas regras.
    useEffect(() => {
        if (chegou) nav.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
    }, [chegou, tipo, aberta]);

    return (
        <nav ref={nav} aria-label="Regras" className="relative min-h-0 overflow-y-auto border-r px-2.5 py-3.5 text-sm leading-5">
            {TIPOS.map((t, i) => (
                <Grupo key={t.id} tipo={t} lista={listas[i]} aberta={t === tipo ? aberta : undefined} doTipoAberto={t === tipo} />
            ))}
        </nav>
    );
}

type GrupoProps = { tipo: Tipo; lista: ReturnType<typeof useTodasAsRegras>[number]; aberta?: string; doTipoAberto: boolean };

function Grupo({ tipo, lista, aberta, doTipoAberto }: GrupoProps) {
    const id = useId();
    const { state } = useLocation();
    const itens = itensDaLista(tipo, lista.data ?? []);
    /** O clique na que já está aberta não cria outra página no histórico. */
    const link = (qual: number | "nova") => {
        const estaAberta = aberta === String(qual);
        return { to: enderecoDaRegra(tipo, qual), state: estaAberta ? state : paraOutraRegra(state), "aria-current": estaAberta ? ("page" as const) : undefined };
    };
    return (
        <section aria-labelledby={id}>
            <div className="flex items-center gap-2 pb-0.5 pl-2.5 pt-2.5">
                <h2 id={id} className="min-w-0 flex-1 text-[13px] font-medium tracking-normal text-muted-foreground [overflow-wrap:anywhere]">
                    {tipo.grupo}
                </h2>
                <Link
                    {...link("nova")}
                    // Excluída a última do grupo, é aqui que o foco fica.
                    {...(doTipoAberto && itens.length === 0 && FOCO_DA_LISTA)}
                    aria-label={`Criar ${tipo.oQue}`}
                    title={`Criar ${tipo.oQue}`}
                    className={cn("flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground aria-[current]:text-foreground", MARCADA)}
                >
                    <Plus aria-hidden="true" strokeWidth={1.75} className="size-4" />
                </Link>
            </div>
            {itens.length > 0 && (
                <ul className="space-y-px">
                    {itens.map(({ id: regra, nome, detalhe }) => {
                        const atual = aberta === String(regra);
                        return (
                            <li key={regra}>
                                <Link
                                    {...link(regra)}
                                    {...(atual && FOCO_DA_LISTA)}
                                    className={cn("block scroll-my-3 rounded-md px-2.5 py-1.5 -outline-offset-2 [overflow-wrap:anywhere] hover:bg-muted aria-[current]:font-semibold", MARCADA)}
                                >
                                    {nome}
                                    {/* Sobre o verde da aberta, o cinza ficaria abaixo de 4,5:1. */}
                                    {detalhe && <span className={cn("text-[13px] font-normal", !atual && "text-muted-foreground")}>, {detalhe}</span>}
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            )}
            {lista.data?.length === 0 && (
                <p className="px-2.5 py-1 text-[13px]">
                    {tipo.feminino ? "Nenhuma" : "Nenhum"} {tipo.oQue}.
                </p>
            )}
            {!lista.data && lista.isFetching && <p className="px-2.5 py-1 text-[13px] text-muted-foreground">Carregando</p>}
            {!lista.data && lista.isError && !lista.isFetching && (
                <div className="px-2.5 py-1 text-[13px]">
                    <p className="[overflow-wrap:anywhere]">{explicarFalha("Não foi possível carregar", lista.error)}</p>
                    <button type="button" onClick={() => void lista.refetch()} className={cn(ELO, "min-h-7")}>
                        Tentar de novo
                    </button>
                </div>
            )}
        </section>
    );
}
