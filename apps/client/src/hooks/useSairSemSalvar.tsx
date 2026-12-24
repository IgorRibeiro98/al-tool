import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";

/** Vai num botão que troca de página, para `useSairSemSalvar` perguntar antes: os links ele já conhece. */
export const SAI_DA_PAGINA = { "data-sai-da-pagina": "" } as const;

/** O link ou botão clicado, se ele tira desta janela a página `aberta`. */
function quemSai(e: MouseEvent, aberta: string): HTMLElement | null {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
    const alvo = (e.target as Element).closest<HTMLElement>("a[href], [data-sai-da-pagina]");
    if (!(alvo instanceof HTMLAnchorElement)) return alvo;
    const fica = (alvo.target && alvo.target !== "_self") || alvo.hasAttribute("download") || alvo.pathname + alvo.search === aberta;
    return fica ? null : alvo;
}

/**
 * Com mudanças não salvas, pergunta antes de sair por um clique ou de fechar a janela. Voltar pelo navegador não
 * passa por aqui: o `BrowserRouter` não deixa impedir.
 */
export function useSairSemSalvar(mudou: boolean): JSX.Element {
    const [alvo, setAlvo] = useState<HTMLElement | null>(null);
    const [aberto, setAberto] = useState(false);
    const liberado = useRef(false);
    const { pathname, search } = useLocation();
    const aberta = pathname + search;

    useEffect(() => {
        if (!mudou) return;
        const aoClicar = (e: MouseEvent) => {
            const quem = liberado.current ? null : quemSai(e, aberta);
            if (!quem) return;
            e.preventDefault();
            e.stopPropagation();
            setAlvo(quem);
            setAberto(true);
        };
        const aoFecharJanela = (e: BeforeUnloadEvent) => e.preventDefault();
        // Antes de todos: o React ouve os cliques mais embaixo.
        window.addEventListener("click", aoClicar, true);
        window.addEventListener("beforeunload", aoFecharJanela);
        return () => {
            window.removeEventListener("click", aoClicar, true);
            window.removeEventListener("beforeunload", aoFecharJanela);
        };
    }, [mudou, aberta]);

    // Quem saiu enquanto salvava: salvou, não há mais o que perder, e a pergunta seria mentira.
    useEffect(() => {
        if (mudou || !aberto) return;
        setAberto(false);
        alvo?.click();
    }, [mudou, aberto, alvo]);

    return (
        <DialogoConfirmar
            aberto={aberto}
            aoFechar={() => setAberto(false)}
            titulo="Sair sem salvar?"
            manter="Continuar editando"
            confirmar="Descartar"
            icone={null}
            aoConfirmar={() => {
                liberado.current = true;
                alvo?.click();
                liberado.current = false;
            }}
        >
            O que você mudou aqui não foi salvo e vai se perder.
        </DialogoConfirmar>
    );
}
