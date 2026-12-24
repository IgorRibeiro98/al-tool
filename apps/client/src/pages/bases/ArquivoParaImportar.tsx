import { ChevronRight, FileSpreadsheet, X } from "lucide-react";
import { memo, useId, useRef } from "react";
import { Campo } from "@/components/razonete/Campo";
import { ELO } from "@/components/razonete/estilo";
import type { Lado } from "@/lib/bases";
import { chaveDoPeriodo, citaOutroPeriodo, periodoDoNome } from "@/lib/periodo";
import { cn } from "@/lib/utils";
import { CampoPeriodo } from "./CampoPeriodo";
import { MaisOpcoes } from "./MaisOpcoes";
import { MensagemDaBase } from "./MensagemDaBase";
import { idDoItem, problemasDe, type Escrito, type ParaImportar } from "./paraImportar";

type ArquivoParaImportarProps = {
    item: ParaImportar;
    bases: Base[] | undefined;
    /** O período que o endereço pede para este lado; "" se não pede. */
    pedido: string;
    /** O nome do outro lado. */
    la: string;
    aoEscrever: (id: number, campos: Escrito) => void;
    aoPassar: (id: number) => void;
    aoTirar: (id: number, lado: Lado) => void;
};

/** Um arquivo solto e o que a pessoa diz dele. Em `memo`: com 30 na tela, cada letra redesenharia todos. */
export const ArquivoParaImportar = memo(function ArquivoParaImportar({ item, bases, pedido, la, aoEscrever, aoPassar, aoTirar }: ArquivoParaImportarProps) {
    const id = useId();
    const campoPeriodo = useRef<HTMLInputElement>(null);
    const escrever = (campos: Escrito) => aoEscrever(item.id, campos);
    const problemas = item.conferido ? problemasDe(item, bases) : {};
    const { name } = item.arquivo;

    const doNome = periodoDoNome(name);
    const nomeDizOutro = !!pedido && !!doNome && item.periodo === pedido && chaveDoPeriodo(doNome) !== chaveDoPeriodo(pedido);
    // Se não é da pessoa nem do nome, o período veio do endereço.
    const nomeCitaOutro = !item.periodoEscrito && !!item.periodo && !doNome && citaOutroPeriodo(name, item.periodo);

    return (
        <div
            id={idDoItem(item.id)}
            role="group"
            tabIndex={-1}
            aria-labelledby={`${id}-arquivo`}
            aria-describedby={item.recusa && `${id}-recusa`}
            className="scroll-mt-3.5 border-b pb-2"
        >
            <div className="flex items-start gap-2">
                <FileSpreadsheet aria-hidden="true" className="mt-1.5 size-4 shrink-0" />
                <p id={`${id}-arquivo`} className="min-w-0 flex-1 py-1 font-semibold leading-5 [overflow-wrap:anywhere]">
                    {name}
                </p>
                <button
                    type="button"
                    data-tirar=""
                    aria-label={`Tirar ${name}`}
                    title="Tirar arquivo"
                    // O segundo clique de um duplo cairia no arquivo que sobe para o lugar deste.
                    onClick={(e) => e.detail < 2 && aoTirar(item.id, item.lado)}
                    className="flex size-7 shrink-0 items-center justify-center rounded-md transition-colors enabled:hover:bg-muted"
                >
                    <X aria-hidden="true" className="size-4" />
                </button>
            </div>
            {item.recusa && (
                <div id={`${id}-recusa`} role="alert">
                    <MensagemDaBase grave>{item.recusa}</MensagemDaBase>
                </div>
            )}
            <div className="flex flex-wrap gap-x-2.5">
                <Campo rotulo="Nome" className="mt-1.5 flex-1 basis-48" valor={item.nome} aoMudar={(nome) => escrever({ nome })} erro={problemas.nome} />
                <CampoPeriodo
                    exemplo="MM/AAAA"
                    className="mt-1.5 w-[7.5rem] shrink-0"
                    refCampo={campoPeriodo}
                    valor={item.periodo}
                    aoMudar={(periodo) => escrever({ periodo })}
                    erro={problemas.periodo}
                >
                    {nomeDizOutro ? (
                        <p>
                            O nome do arquivo diz {doNome}.{" "}
                            <button
                                type="button"
                                onClick={() => {
                                    escrever({ periodo: doNome });
                                    campoPeriodo.current?.focus(); // o botão vai sumir
                                }}
                                className={cn(ELO, "min-h-7")}
                            >
                                Usar {doNome}
                            </button>
                        </p>
                    ) : (
                        nomeCitaOutro && <p>O nome do arquivo cita outro período. Confira.</p>
                    )}
                </CampoPeriodo>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4">
                <button
                    type="button"
                    aria-expanded={item.aberto}
                    aria-controls={item.aberto ? `${id}-opcoes` : undefined}
                    onClick={() => escrever({ aberto: !item.aberto })}
                    className="flex min-h-8 items-center gap-1.5 rounded pr-2 font-semibold"
                >
                    <ChevronRight
                        aria-hidden="true"
                        className={cn("size-4 shrink-0 transition-transform duration-120 motion-reduce:transition-none", item.aberto && "rotate-90")}
                    />
                    Mais opções
                </button>
                <button type="button" data-passar="" onClick={() => aoPassar(item.id)} className={cn(ELO, "min-h-8")}>
                    Passar para {la}
                </button>
            </div>
            {item.aberto && (
                <div id={`${id}-opcoes`} className="-mt-1.5 pb-2">
                    <MaisOpcoes item={item} problemas={problemas} aoEscrever={escrever} />
                </div>
            )}
        </div>
    );
});
