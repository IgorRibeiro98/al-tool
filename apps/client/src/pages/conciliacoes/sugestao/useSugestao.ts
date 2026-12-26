import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { explicarFalha, mensagemDoErro, naoExiste } from "@/hooks/useNotas";
import {
    cancelarBusca,
    comecarBusca,
    lerBusca,
    salvarSugestao,
    type PedidoDeBusca,
    type Proposta,
    type RegraParaSalvar,
} from "@/services/sugestaoDeRegraService";

const INTERVALO_MS = 1_000;

export type BasesDaBusca = { a: Base[]; b: Base[] };
/** Sem nada, a busca é do zero. */
export type OQueProcurar = Pick<PedidoDeBusca, "chave" | "valor">;
export type FalhaDaBusca = {
    texto: string;
    codigo: string | null;
    /** O mesmo pedido já falhou duas vezes seguidas: só outro pode dar certo. */
    definitiva: boolean;
};
export type Busca = {
    /** `parada`: cancelada por quem usa o painel, ou ainda não pedida. */
    estado: "parada" | "procurando" | "pronta" | "falhou";
    /** O que o app está fazendo. */
    etapa: string;
    /** A última que chegou. Só é a do que se pediu com `estado` "pronta". */
    proposta: Proposta | null;
    falha: FalhaDaBusca | null;
};

const PREPARANDO = "Preparando a busca";
const PAROU = "A busca parou.";
const INICIAL: Busca = { estado: "parada", etapa: PREPARANDO, proposta: null, falha: null };
const ids = (bases: Base[]) => bases.map((b) => b.id);

/**
 * Uma busca por vez. Cada pedido tem a sua vez, e a resposta de quem já a perdeu não muda nada. Quem usa chama
 * `cancelar` ao sair da tela.
 */
export function useSugestao(bases: BasesDaBusca) {
    const [busca, setBusca] = useState(INICIAL);
    const agora = useRef(bases);
    useLayoutEffect(() => {
        agora.current = bases;
    });
    const vez = useRef(0);
    /** A que está em curso no servidor. */
    const emCurso = useRef<string | null>(null);
    const relogio = useRef<number>();
    /** O último pedido de começar. O próximo espera a resposta dele: fora de ordem, o velho cancelaria o novo. */
    const criando = useRef<Promise<unknown>>(Promise.resolve());
    /** O último pedido que o servidor tentou e não conseguiu. */
    const falhou = useRef<string | null>(null);

    const parar = useCallback(() => {
        window.clearTimeout(relogio.current);
        const id = emCurso.current;
        emCurso.current = null;
        return { id, minha: ++vez.current };
    }, []);

    const cancelar = useCallback(() => {
        const { id } = parar();
        if (id) cancelarNoServidor(id);
        setBusca((b) => (b.estado === "procurando" ? { ...b, estado: "parada" } : b));
    }, [parar]);

    const comecar = useCallback(
        async (oQue: OQueProcurar = {}) => {
            const { minha } = parar(); // a anterior, o servidor cancela ao receber esta
            const vale = () => vez.current === minha;
            const falhar = (texto: string, codigo: string | null = null, definitiva = false) => {
                emCurso.current = null;
                setBusca((b) => ({ ...b, estado: "falhou", falha: { texto, codigo, definitiva } }));
            };
            setBusca((b) => ({ estado: "procurando", etapa: PREPARANDO, proposta: oQue.chave ? b.proposta : null, falha: null }));

            const perguntar = async (id: string) => {
                try {
                    const { data } = await lerBusca(id);
                    if (!vale()) return;
                    if (data.estado === "pronta") {
                        emCurso.current = null;
                        falhou.current = null;
                        setBusca({ ...INICIAL, estado: "pronta", proposta: data.proposta });
                    } else if (data.estado === "falhou") {
                        const pedido = JSON.stringify(oQue);
                        falhar(data.erro, data.codigo, falhou.current === pedido);
                        falhou.current = pedido;
                    } else if (data.estado === "cancelada") falhar(data.erro ?? PAROU);
                    else {
                        const { etapa } = data;
                        setBusca((b) => ({ ...b, etapa }));
                        relogio.current = window.setTimeout(() => void perguntar(id), INTERVALO_MS);
                    }
                } catch (erro) {
                    if (!vale()) return;
                    // Sem resposta, a busca pode continuar no servidor, sem ninguém para ver.
                    if (!naoExiste(erro)) cancelarNoServidor(id);
                    falhar(naoExiste(erro) ? PAROU : explicarFalha("A busca parou", erro));
                }
            };

            const criar = criando.current.then(() => (vale() ? comecarBusca({ a: ids(agora.current.a), b: ids(agora.current.b), ...oQue }) : null));
            criando.current = criar.catch(() => {});
            try {
                const resposta = await criar;
                if (!resposta) return;
                const { id } = resposta.data;
                if (!vale()) return cancelarNoServidor(id);
                emCurso.current = id;
                await perguntar(id);
            } catch (erro) {
                if (vale()) falhar(mensagemDoErro(erro) ?? explicarFalha("Não foi possível procurar a regra", erro));
            }
        },
        [parar],
    );

    const salvar = useCallback(async (regra: RegraParaSalvar) => (await salvarSugestao(regra)).data, []);

    return { busca, comecar, cancelar, salvar };
}

/** Se não der, a busca termina sozinha, e o resultado se perde. */
function cancelarNoServidor(id: string) {
    cancelarBusca(id).catch(() => {});
}
