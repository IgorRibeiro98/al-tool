import { Plus } from "lucide-react";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ELO } from "@/components/razonete/estilo";
import { useImportar } from "@/hooks/useImportar";
import { BASE_DO_LADO, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { opcoesDeBase } from "./escolhaDaCopia";

type EscolhaDeBaseProps = {
    lado: Lado;
    /** É a base que recebe a cópia. */
    recebe: boolean;
    bases: Base[];
    escolhida: number | null;
    /** Ela entrou sozinha. */
    proposta: boolean;
    problema?: string;
    falha?: { mensagem: string; aoTentar: () => void };
    aoEscolher: (id: number) => void;
};

/** A base de um lado. Sem nenhuma, o lugar dela. */
export function EscolhaDeBase({ lado, recebe, bases, escolhida, proposta, problema, falha, aoEscolher }: EscolhaDeBaseProps) {
    const importar = useImportar();
    const nome = BASE_DO_LADO[lado];
    const opcoes = opcoesDeBase(bases, lado);
    const papel = recebe ? "Recebe as colunas" : "De onde vêm as colunas";
    if (opcoes.length === 0) {
        return (
            <div data-problema={problema && ""}>
                <p className="mb-1.5 leading-7 text-muted-foreground">{papel}</p>
                <AreaTracejada aoClicar={() => importar(TIPO_DO_LADO[lado])} aoSoltar={(arquivos) => importar(TIPO_DO_LADO[lado], { arquivos })}>
                    <Plus aria-hidden="true" className="size-4 shrink-0" />
                    Importar {nome}
                </AreaTracejada>
                {problema && <p className="mt-1 text-[13px] leading-5">{problema}</p>}
            </div>
        );
    }
    return (
        <div data-problema={(problema || falha) && ""}>
            <div className="mb-1.5 flex items-start justify-between gap-3">
                <p className="leading-7 text-muted-foreground">{papel}</p>
                <button type="button" aria-label={`Importar ${nome}`} onClick={() => importar(TIPO_DO_LADO[lado])} className={cn(ELO, "min-h-7 shrink-0 text-[13px]")}>
                    Importar
                </button>
            </div>
            <CampoDeEscolha
                rotuloNaEspinha
                rotulo={nome[0].toUpperCase() + nome.slice(1)}
                valor={escolhida == null ? "" : String(escolhida)}
                opcoes={opcoes}
                aoEscolher={(id) => aoEscolher(Number(id))}
                convite="Escolher base"
                sumiu="Base excluída"
                recado={proposta && bases.some((b) => b.id === escolhida) && "Entrou por ser a única do mesmo período."}
                erro={problema}
                falha={falha}
            />
        </div>
    );
}
