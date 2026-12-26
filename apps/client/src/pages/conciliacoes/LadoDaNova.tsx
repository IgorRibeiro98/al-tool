import { Plus } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { Opcao } from "@/components/razonete/Opcao";
import { Input } from "@/components/ui/input";
import { useImportar } from "@/hooks/useImportar";
import { lendo, nomeDaBase, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { SugestaoDeFormato } from "../bases/SugestaoDeFormato";
import { achada, detalheDaBase, impedimento } from "./basesDaNova";
import { ColunasQueFaltam } from "./ColunasQueFaltam";
import type { Falta } from "./faltas";
import { useGravandoNomes } from "./gravandoNomes";
import { porConferir, type GrupoDeNomes } from "./nomes";
import { NomesConferidos } from "./NomesConferidos";
import { PainelDosNomes } from "./PainelDosNomes";
import { Problema } from "./Problema";
import { basesJuntas, DO_LADO } from "./textosDaNova";

/** Com mais que isto, procurar é mais rápido que rolar. */
const CABEM_SEM_BUSCA = 12;

type LadoDaNovaProps = {
    lado: Lado;
    /** `id` do título da coluna. */
    titulo: string;
    /** As do lado, na ordem em que aparecem. */
    bases: Base[];
    marcadas: Base[];
    aoMarcar: (id: number, marcada: boolean) => void;
    /** Por que nenhuma etapa usa este lado; nulo se alguma usa. */
    semUso: string | null;
    /** Sem uso, o lado fica desabilitado. */
    apagaSemUso: boolean;
    problema?: string;
    /** Por que as marcadas não podem ser juntadas. */
    impedimento?: string;
    faltas: Falta[];
    /** Os que têm colunas com outro nome, por conferir ou já conferidas. */
    grupos: GrupoDeNomes[];
    /** O que os painéis deles têm em comum. */
    nomes: Omit<ComponentProps<typeof PainelDosNomes>, "id" | "grupo">;
    /** O que as sugestões de formato têm em comum. */
    formato: Pick<ComponentProps<typeof SugestaoDeFormato>, "travada" | "aoMudar">;
};

export function LadoDaNova({ lado, titulo, bases, marcadas, aoMarcar, semUso, apagaSemUso, problema, impedimento: naoSeJuntam, faltas, grupos, nomes, formato }: LadoDaNovaProps) {
    const id = useId();
    const [busca, setBusca] = useState("");
    const importar = useImportar();
    const travada = useGravandoNomes();
    const lista = useRef<HTMLUListElement>(null);
    const { base: qual } = DO_LADO[lado];

    // Quem chega com bases já marcadas tem de vê-las. A primeira por último: se não couberem todas, é ela que fica.
    useLayoutEffect(() => {
        const vistas = lista.current?.querySelectorAll("[data-marcada]");
        [vistas?.[vistas.length - 1], vistas?.[0]].forEach((item) => item?.scrollIntoView({ block: "nearest" }));
    }, []);

    const estaMarcada = (id: number) => marcadas.some((b) => b.id === id);
    const naTela = bases.filter((b) => estaMarcada(b.id) || achada(b, busca));
    const nadaAchado = busca.trim() !== "" && !bases.some((b) => achada(b, busca));
    const soltas = faltas.filter((f) => !estaMarcada(f.baseId));
    const apagado = !!semUso && apagaSemUso;
    const juntas = !semUso && marcadas.length > 1;
    const aviso = semUso ? `${id}-uso` : problema || naoSeJuntam ? `${id}-problema` : undefined;

    return (
        <div className="flex min-h-0 min-w-0 flex-col text-sm">
            {semUso && (
                <p id={`${id}-uso`} className="mx-4 shrink-0 px-2.5 pt-3 leading-5">
                    {semUso}
                </p>
            )}
            <fieldset disabled={apagado} aria-labelledby={titulo} aria-describedby={aviso} className="flex min-h-0 min-w-0 flex-1 flex-col">
                {bases.length > CABEM_SEM_BUSCA && (
                    // Fora da parte que rola: a tela pode abrir já rolada até uma base marcada.
                    <div className={cn("shrink-0 px-4 pt-3", apagado && "opacity-60")}>
                        <label htmlFor={`${id}-busca`} className="mb-1 block font-semibold">
                            Procurar base
                        </label>
                        <Input
                            id={`${id}-busca`}
                            type="search"
                            className="h-9 disabled:opacity-100"
                            autoComplete="off"
                            value={busca}
                            onChange={(e) => setBusca(e.target.value)}
                            // Enter aqui é de quem procura, e não de quem terminou.
                            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                        />
                    </div>
                )}
                {/* `relative`: os campos escondidos do Radix são absolutos, e fora daqui esticariam a página. */}
                {/* `scroll-pb`: a base que recebe o foco não pode parar atrás da frase presa embaixo. */}
                <div className={cn("relative min-h-0 flex-1 overflow-y-auto px-4 py-3", juntas && "scroll-pb-[calc(20vh+3.25rem)]")}>
                    {soltas.length > 0 && (
                        <div data-problema="">
                            <ColunasQueFaltam faltas={soltas} className="px-2.5 pb-2" />
                        </div>
                    )}
                    <div data-problema={problema || naoSeJuntam ? "" : undefined}>
                        {problema && (
                            <Problema id={`${id}-problema`} className="px-2.5 pb-2 font-semibold">
                                {problema}
                            </Problema>
                        )}
                        {/* Sempre na tela: o leitor só anuncia o que entra num lugar que ele já conhecia. */}
                        <div role="status">
                            {naoSeJuntam && (
                                <Problema id={`${id}-problema`} className="px-2.5 pb-2 font-semibold">
                                    {naoSeJuntam}
                                </Problema>
                            )}
                        </div>
                        {bases.length === 0 && <p className="px-2.5 pb-3 pt-1">Nenhuma {qual} ainda.</p>}
                        <ul ref={lista} className="space-y-0.5">
                            {naTela.map((b) => {
                                const marcada = estaMarcada(b.id);
                                const grupo = grupos.find((g) => g.bases.some((x) => x.id === b.id));
                                // O painel fica sob a primeira do grupo na tela, e as outras apontam para ele.
                                const primeira = grupo && naTela.find((x) => grupo.bases.some((y) => y.id === x.id))!;
                                const pergunta = !!grupo && porConferir(grupo).length > 0;
                                const dela = pergunta ? [] : faltas.filter((f) => f.baseId === b.id);
                                const motivo = impedimento(b);
                                const explicacao = `${id}-${b.id}`;
                                const conferidos = primeira && `${id}-${primeira.id}-conferidos`;
                                const explicadaPor = [pergunta && `${id}-${primeira!.id}`, (motivo || dela.length > 0) && explicacao, conferidos];
                                return (
                                    <li key={b.id} data-base="" className="scroll-my-3" data-marcada={marcada ? "" : undefined} data-problema={dela.length > 0 ? "" : undefined}>
                                        <Opcao
                                            nome={nomeDaBase(b)}
                                            detalhe={detalheDaBase(b)}
                                            marcada={marcada}
                                            aoMudar={(sim) => aoMarcar(b.id, sim)}
                                            desabilitada={apagado || !!motivo}
                                            travada={travada}
                                            explicadaPor={explicadaPor.filter(Boolean).join(" ")}
                                        />
                                        {motivo && (
                                            <p
                                                id={explicacao}
                                                className={cn("-mt-1.5 pb-2 pl-9 pr-2.5 text-[13px] leading-5 [overflow-wrap:anywhere]", apagado && "opacity-60")}
                                            >
                                                {motivo}
                                            </p>
                                        )}
                                        {dela.length > 0 && <ColunasQueFaltam id={explicacao} faltas={dela} className="px-2.5 pb-2 pt-1.5" />}
                                        {pergunta && primeira === b && <PainelDosNomes id={explicacao} grupo={grupo} {...nomes} />}
                                        {grupo && primeira === b && (
                                            <NomesConferidos
                                                id={conferidos!}
                                                grupo={grupo}
                                                aoTrocar={nomes.aoConfirmar}
                                                esperando={nomes.esperando}
                                                recusados={nomes.recusados}
                                            />
                                        )}
                                        {/* Por último: ela chega e sai sem mover o painel, de que Conciliar depende. */}
                                        {marcada && !semUso && !!b.tabela_sqlite && !lendo(b) && (
                                            <SugestaoDeFormato base={b} className="px-2.5 pb-3 pt-1.5" {...formato} />
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                        {nadaAchado && (
                            <p role="status" className="px-2.5 py-2 leading-5 [overflow-wrap:anywhere]">
                                Nenhuma{marcadas.length > 0 && " outra"} base com “{busca.trim()}”.
                            </p>
                        )}
                        {juntas && (
                            // Presa embaixo enquanto a lista rola: as marcadas podem estar longe umas das outras. `-bottom-3`
                            // cobre a folga da coluna, por onde a lista apareceria debaixo da frase. Comprida demais, ela
                            // rola por dentro, e o Chromium põe no Tab o que rola.
                            <p className="sticky -bottom-3 max-h-[20vh] overflow-y-auto bg-background p-2.5 leading-5 text-muted-foreground -outline-offset-2 [overflow-wrap:anywhere]">
                                {basesJuntas(marcadas)}
                            </p>
                        )}
                        <div className={apagado ? "mt-2 opacity-60" : "mt-2"}>
                            <AreaTracejada
                                aoClicar={() => importar(TIPO_DO_LADO[lado])}
                                aoSoltar={apagado ? undefined : (arquivos) => importar(TIPO_DO_LADO[lado], { arquivos })}
                            >
                                <Plus aria-hidden="true" className="size-4 shrink-0" />
                                Importar {qual}
                            </AreaTracejada>
                        </div>
                    </div>
                </div>
            </fieldset>
        </div>
    );
}
