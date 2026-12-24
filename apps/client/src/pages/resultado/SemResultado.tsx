import { Loader2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Button } from "@/components/ui/button";
import { etapaDaRodada } from "@/lib/conciliacaoStatus";

/** O que aparece no lugar do resultado, quando ainda não há ou não vai haver um. */
function Aviso({ titulo, apoio, children }: { titulo: string; apoio?: ReactNode; children: ReactNode }) {
    return (
        <>
            <CabecalhoPagina titulo={titulo} apoio={apoio} />
            <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">{children}</div>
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

type DaRodada = { titulo: string; apoio: ReactNode; job: JobConciliacao };

export function Rodando({ titulo, apoio, job }: DaRodada) {
    return (
        <Aviso titulo={titulo} apoio={apoio}>
            <p role="status" className="flex items-center gap-2 font-semibold">
                <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
                {job.status === "DONE" ? "Abrindo o resultado" : etapaDaRodada(job)}
            </p>
            <p className="mt-1 text-muted-foreground">O resultado aparece aqui quando a rodada terminar.</p>
        </Aviso>
    );
}

export function NaoRodou({ titulo, apoio, job }: DaRodada) {
    return (
        <Aviso titulo={titulo} apoio={apoio}>
            <div role="alert">
                <h2 className="titulo text-[17px] leading-6">Não rodou</h2>
                <p className="mt-1 max-w-[70ch] [overflow-wrap:anywhere]">{job.erro || "A rodada parou sem dizer o motivo."}</p>
            </div>
            <Button asChild className="mt-4 h-9 px-3">
                <Link to="/conciliacoes/new">Rodar de novo</Link>
            </Button>
        </Aviso>
    );
}

/** O pedido falhou, e a conciliação pode estar inteira. */
export function Falha({ mensagem, aoTentar }: { mensagem?: string; aoTentar: () => void }) {
    const botao = useRef<HTMLButtonElement>(null);
    // Entrou no lugar da tabela, e o foco podia estar nela.
    useEffect(() => {
        if (document.activeElement === document.body) botao.current?.focus();
    }, []);
    return (
        <div>
            <p role="alert" className="max-w-[70ch] [overflow-wrap:anywhere]">
                {mensagem ? `O app respondeu: ${mensagem}` : "O app não respondeu. Veja se ele ainda está aberto e tente de novo."}
            </p>
            <Button
                ref={botao}
                variant="outline"
                className="mt-4 h-9 px-3"
                onClick={(e) => {
                    // O botão vai sumir: o foco espera o resultado na página.
                    e.currentTarget.closest("main")?.focus();
                    aoTentar();
                }}
            >
                Tentar de novo
            </Button>
        </div>
    );
}

export function NaoAbriu(props: Parameters<typeof Falha>[0]) {
    return (
        <Aviso titulo="Não foi possível abrir a conciliação">
            <Falha {...props} />
        </Aviso>
    );
}
