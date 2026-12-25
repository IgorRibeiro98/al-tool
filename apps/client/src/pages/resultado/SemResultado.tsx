import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Falha } from "@/components/razonete/Falha";
import { Button } from "@/components/ui/button";
import { erroDaRodada, etapaDaRodada } from "@/lib/conciliacaoStatus";
import { CorrigirAsRegras } from "../conciliacoes/CorrigirAsRegras";
import { DA_CONCILIACAO } from "../regras/volta";

/** O que aparece no lugar do resultado, quando ainda não há ou não vai haver um. */
export function Corpo({ children }: { children: ReactNode }) {
    return <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">{children}</div>;
}

/** O mesmo, quando também não há conciliação para dar o título. */
export function Aviso({ titulo, children }: { titulo: string; children: ReactNode }) {
    return (
        <>
            <CabecalhoPagina titulo={titulo} />
            <Corpo>{children}</Corpo>
        </>
    );
}

export function NaoExiste() {
    return (
        <Aviso titulo="Esta conciliação não existe mais">
            <p>Ela foi excluída, ou o resultado dela foi apagado.</p>
            <Button asChild variant="outline" className="mt-4 h-9 px-3">
                <Link to="/">Ir para Conciliações</Link>
            </Button>
        </Aviso>
    );
}

export function Rodando({ job }: { job: JobConciliacao }) {
    return (
        <Corpo>
            <p role="status" className="flex items-center gap-2 font-semibold">
                <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
                {job.status === "DONE" ? "Abrindo o resultado" : etapaDaRodada(job)}
            </p>
            <p className="mt-1 text-muted-foreground">O resultado aparece aqui quando a rodada terminar.</p>
        </Corpo>
    );
}

export function NaoRodou({ job }: { job: JobConciliacao }) {
    return (
        <Corpo>
            <div role="alert">
                <h2 className="titulo text-[17px] leading-6">Não rodou</h2>
                <p className="mt-1 max-w-[70ch] [overflow-wrap:anywhere]">{erroDaRodada(job)}</p>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button asChild className="h-9 px-3">
                    <Link to={`/conciliacoes/new?de=${job.id}`}>Rodar de novo</Link>
                </Button>
                <CorrigirAsRegras job={job} volta={DA_CONCILIACAO} />
            </div>
        </Corpo>
    );
}

export function NaoAbriu(props: Parameters<typeof Falha>[0]) {
    return (
        <Aviso titulo="Não foi possível abrir a conciliação">
            <Falha {...props} />
        </Aviso>
    );
}
