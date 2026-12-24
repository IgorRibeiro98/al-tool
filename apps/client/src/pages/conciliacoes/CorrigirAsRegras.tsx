import { Link } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";
import { enderecoDaRegra } from "../regras/tipos";
import type { EstadoDaVolta } from "../regras/volta";

type CorrigirAsRegrasProps = { job: JobConciliacao; volta: EstadoDaVolta; className?: string };

/** Numa rodada que falhou. A que não usou regra de conciliação não tem por onde começar. */
export function CorrigirAsRegras({ job, volta, className }: CorrigirAsRegrasProps) {
    if (!job.config_conciliacao_id) return null;
    return (
        <Link to={enderecoDaRegra("conciliacao", job.config_conciliacao_id)} state={volta} className={cn(ELO, "inline-flex min-h-7 items-center", className)}>
            Corrigir as regras
        </Link>
    );
}
