import { TriangleAlert } from "lucide-react";
import { ELO } from "@/components/razonete/estilo";
import { useAvisos } from "@/hooks/useAvisos";
import { cn } from "@/lib/utils";
import type { EscopoAviso } from "@/services/avisosService";

const BOTAO = cn(ELO, "-my-1 inline-block py-1 text-foreground");

type EstadoDosDadosProps = {
    escopo?: EscopoAviso;
    id: number;
    aoAbrir: () => void;
    /** Sem aviso nenhum, nada: há outra coisa errada à vista. */
    soProblemas?: boolean;
};

/** Se há problema nos dados, e o caminho até ele. O que é só informação fica nos detalhes do arquivo. */
export function EstadoDosDados({ escopo = "base", id, aoAbrir, soProblemas }: EstadoDosDadosProps) {
    const { data: avisos, isError, refetch } = useAvisos(escopo, id, { refetchOnMount: "always" });
    if (avisos) {
        const problemas = avisos.filter((a) => a.severidade !== "info");
        if (problemas.length === 0) return soProblemas ? null : <span>Nenhum problema nos dados.</span>;
        const grave = problemas.some((a) => a.severidade === "erro");
        return (
            <button type="button" onClick={aoAbrir} className={BOTAO}>
                <TriangleAlert aria-hidden="true" className={cn("-mt-0.5 mr-1.5 inline size-4", grave ? "text-marca-erro" : "text-marca-aviso")} />
                {problemas.length === 1 ? "1 aviso" : `${problemas.length} avisos`}
            </button>
        );
    }
    if (!isError) return null;
    return (
        <>
            <span>Não foi possível carregar os avisos. </span>
            <button
                type="button"
                onClick={(e) => {
                    e.currentTarget.closest("main")?.focus(); // o botão vai sumir
                    void refetch();
                }}
                className={BOTAO}
            >
                Tentar de novo
            </button>
        </>
    );
}
