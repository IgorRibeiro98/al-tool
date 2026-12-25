import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBlocker, useLocation, useNavigate } from "react-router-dom";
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

/** "saiu": deixou a tela, ou descartou o que mudou. "esperou": a pergunta de sair estava aberta, e a pessoa ficou. */
export type Permanencia = "saiu" | "esperou" | "ficou";

/**
 * Com mudanças não salvas, pergunta antes de sair por um clique, de voltar ou avançar pelo navegador, ou de fechar a
 * janela. Precisa de um roteador de dados (`createBrowserRouter`): só ele deixa impedir a volta.
 *
 * `acompanhar` é para quem vai esperar uma leitura: o que ele devolve diz, depois dela, se a pessoa ainda está aqui. Com
 * a pergunta de sair aberta, ele espera a resposta: o que viesse a seguir abriria em cima dela.
 */
export function useSairSemSalvar(mudou: boolean): { perguntaAoSair: JSX.Element; acompanhar: () => () => Promise<Permanencia> } {
    /** O que foi clicado ou, no histórico do navegador, quantos passos. */
    const [alvo, setAlvo] = useState<HTMLElement | number | null>(null);
    const [aberto, setAberto] = useState(false);
    const liberado = useRef(false);
    const navegar = useNavigate();
    const local = useLocation();
    const aberta = local.pathname + local.search;

    /** Já respondeu que sai: a próxima navegação é essa, e não se pergunta de novo. */
    const respondeu = useRef(false);
    // O lugar no histórico, que o roteador guarda na entrada. Quando ele pergunta, o navegador já está na outra.
    const lugar = useRef<number>();
    const passos = useRef(-1);
    useEffect(() => {
        lugar.current = window.history.state?.idx;
    }, [local]);
    const bloqueio = useBlocker(
        useCallback(
            ({ historyAction }) => {
                const jaRespondeu = respondeu.current;
                respondeu.current = false;
                if (!mudou || jaRespondeu || historyAction !== "POP") return false;
                passos.current = window.history.state?.idx - lugar.current! || -1;
                return true;
            },
            [mudou],
        ),
    );
    useEffect(() => {
        if (bloqueio.state !== "blocked") return;
        // O roteador já voltou o endereço. Quem sai depois da pergunta refaz os passos: salvar no meio pode trocar o endereço.
        bloqueio.reset();
        setAlvo(passos.current);
        setAberto(true);
    }, [bloqueio]);
    const seguir = useCallback(() => {
        respondeu.current = true;
        if (typeof alvo === "number") navegar(alvo);
        else alvo?.click();
    }, [alvo, navegar]);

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

    const descartes = useRef(0);
    const naTela = useRef(false);
    const abertoAgora = useRef(false);
    const esperam = useRef<(() => void)[]>([]);
    const avisar = () => esperam.current.splice(0).forEach((seguir) => seguir());
    useLayoutEffect(() => {
        abertoAgora.current = aberto;
        if (!aberto) avisar();
    }, [aberto]);
    useLayoutEffect(() => {
        naTela.current = true;
        return () => {
            naTela.current = false;
            avisar();
        };
    }, []);
    const acompanhar = () => {
        const antes = descartes.current;
        const foiEmbora = () => !naTela.current || descartes.current !== antes;
        return async (): Promise<Permanencia> => {
            if (foiEmbora()) return "saiu";
            if (!abertoAgora.current) return "ficou";
            await new Promise<void>((seguir) => esperam.current.push(seguir));
            return foiEmbora() ? "saiu" : "esperou";
        };
    };

    // Quem saiu enquanto salvava: salvou, não há mais o que perder, e a pergunta seria mentira.
    useEffect(() => {
        if (mudou || !aberto) return;
        setAberto(false);
        seguir();
    }, [mudou, aberto, seguir]);

    const perguntaAoSair = (
        <DialogoConfirmar
            aberto={aberto}
            aoFechar={() => setAberto(false)}
            titulo="Sair sem salvar?"
            manter="Continuar editando"
            confirmar="Descartar"
            icone={null}
            aoConfirmar={() => {
                // A outra página pode demorar a chegar, e até lá esta continua montada.
                descartes.current++;
                liberado.current = true;
                seguir();
                liberado.current = false;
            }}
        >
            O que você mudou aqui não foi salvo e vai se perder.
        </DialogoConfirmar>
    );
    return { perguntaAoSair, acompanhar };
}
