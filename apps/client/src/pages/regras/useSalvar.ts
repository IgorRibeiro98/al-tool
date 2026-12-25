import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { explicarFalha } from "@/hooks/useNotas";
import type { Permanencia } from "@/hooks/useSairSemSalvar";
import { esteTipo, type Gravada } from "./tipos";
import { JaExplicado, type Campos, type Formulario, type Problema } from "./useFormulario";

/** Antes de salvar o que muda mais do que esta. As opções vão para `paraEnviar`; a primeira é a recomendada. */
export type PerguntaAoSalvar = { titulo: string; texto: ReactNode; opcoes: [OpcaoAoSalvar, OpcaoAoSalvar]; /** Muda quando muda o que a pessoa precisa saber. */ assinatura: string };
type OpcaoAoSalvar = { texto: string; escolha?: unknown };

/** O que conferir no banco antes de salvar, para quem pode mudar mais do que esta. */
export type Conferencia<R, L> = {
    /** Se o que está na tela pede a conferência. */
    precisa: boolean;
    ler: () => Promise<L>;
    /** `antes`: como ela era quando a pessoa clicou. Nulo: só ela muda. "parar": ela mesma mudou, e a tela já diz. */
    decidir: (lido: L, antes: R | undefined) => PerguntaAoSalvar | "parar" | null;
};

type Tela<R extends Gravada, C extends Campos, L> = { form: Formulario<R, C>; problemas: Problema<C>[]; conferencia?: Conferencia<R, L> };

/**
 * Salvar espera leituras, e nessa espera a pessoa continua mexendo, ou vai embora. Por isso tudo se lê primeiro, e só
 * depois se decide, sobre a tela como ela está, sem outra espera até o primeiro pedido. Dali em diante vai até o fim:
 * parar no meio deixaria meia mudança gravada.
 */
export function useSalvar<R extends Gravada, C extends Campos, L>(daTela: Tela<R, C, L>, acompanhar: () => () => Promise<Permanencia>) {
    const agora = useRef(daTela);
    useLayoutEffect(() => {
        agora.current = daTela;
    });
    const [pergunta, setPergunta] = useState<PerguntaAoSalvar | null>(null);
    const [perguntando, setPerguntando] = useState(false);
    /** A regra como era quando a pessoa clicou em Salvar: a resposta à pergunta também é sobre ela. */
    const partiuDe = useRef<R>();
    /** E se ela era nova: a que outra janela excluiu enquanto a pergunta estava aberta não vira outra. */
    const eraNova = useRef(false);

    const conferirQuemUsa = ({ ler }: Conferencia<R, L>) =>
        ler().catch((erro) => {
            throw new JaExplicado(explicarFalha(`Não foi possível conferir quem mais usa ${esteTipo(daTela.form.tipo).toLowerCase()}, e nada foi salvo`, erro));
        });

    /** `respondida`: a pergunta que a pessoa leu, e qual das opções dela. Devolve a pergunta que ainda falta responder. */
    const seguir = async (dizer: (oQue: "Salvando" | "Conferindo") => void, respondida?: { pergunta: PerguntaAoSalvar; qual: 0 | 1 }) => {
        const permanencia = acompanhar();
        for (;;) {
            const antes = agora.current;
            const conferir = antes.conferencia?.precisa ? antes.conferencia : null;
            dizer(conferir ? "Conferindo" : "Salvando");
            const lido = conferir && { quem: await conferirQuemUsa(conferir) };
            const noBanco = await antes.form.lerDoBanco();
            const ficou = await permanencia();
            if (ficou === "saiu") return;
            // A pergunta de sair pode ter ficado aberta muito tempo: o que se leu antes dela já é velho.
            if (ficou === "esperou") continue;

            const { form, problemas, conferencia } = agora.current;
            // Desfez tudo, ou outra janela a excluiu: não é mais o que ela pediu para salvar.
            if (form.nova !== eraNova.current || (!form.nova && !form.mudou)) return;
            if (form.mudadaFora(noBanco, partiuDe.current) || !form.conferir(problemas)) return;
            if (conferencia?.precisa && !lido) continue;
            const decisao = conferencia?.precisa && lido ? conferencia.decidir(lido.quem, partiuDe.current) : null;
            if (decisao === "parar") return;
            // A resposta vale para o que a pessoa leu: se isso mudou enquanto ela lia, a pergunta é outra.
            if (decisao && decisao.assinatura !== respondida?.pergunta.assinatura) return decisao;
            dizer("Salvando");
            return void (await form.gravar(noBanco, decisao?.opcoes[respondida!.qual].escolha));
        }
    };

    const salvar = async () => {
        const { form, problemas } = agora.current;
        if (!form.podeSalvar(problemas)) return;
        partiuDe.current = form.gravada;
        eraNova.current = form.nova;
        await form.salvando(async (dizer) => {
            const falta = await seguir(dizer);
            if (!falta) return;
            setPergunta(falta);
            setPerguntando(true);
        });
    };

    const responder = (qual: 0 | 1) => async () => {
        const { form, problemas } = agora.current;
        if (!form.podeSalvar(problemas)) return;
        let outra: PerguntaAoSalvar | void;
        await form.salvando(async (dizer) => {
            outra = await seguir(dizer, { pergunta: pergunta!, qual });
        });
        if (!outra) return;
        setPergunta(outra);
        throw new Error("o que a pergunta dizia mudou enquanto ela estava aberta");
    };

    return { salvar, responder, pergunta, perguntando, fecharPergunta: () => setPerguntando(false) };
}
