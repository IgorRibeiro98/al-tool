import { cn } from "@/lib/utils";
import { ELO } from "./estilo";
import { Falha } from "./Falha";

type FalhaDaListaProps = { mensagem?: string; aoTentar: () => void };

/** A lista não veio, e não há nada para mostrar. */
export function ListaNaoAbriu({ mensagem, aoTentar }: FalhaDaListaProps) {
    return (
        <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">
            <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível abrir a lista</h2>
            <Falha mensagem={mensagem} aoTentar={aoTentar} />
        </div>
    );
}

/** A lista continua na tela, com o que já se sabia. */
export function ListaDesatualizada({ aoTentar }: Pick<FalhaDaListaProps, "aoTentar">) {
    return (
        <div role="alert" className="mb-3 flex items-center gap-3">
            <p>Não foi possível atualizar a lista.</p>
            <button type="button" onClick={aoTentar} className={cn(ELO, "min-h-7")}>
                Tentar de novo
            </button>
        </div>
    );
}
