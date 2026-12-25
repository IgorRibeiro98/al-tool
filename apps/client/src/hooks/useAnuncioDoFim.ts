import { useEffect, useRef, useState } from "react";

const EM_CURSO = ["PENDING", "RUNNING"];

type Rodada = { id: number; status: string; updated_at?: string | null };

const emCurso = ({ status }: Rodada) => EM_CURSO.includes(status);

/** O que estava guardado de outro filtro pode ser de antes do que já se viu. No mesmo segundo, o fim vem depois. */
const eDeAntes = (item: Rodada, visto: Rodada) => {
    const [dela, vista] = [item.updated_at ?? "", visto.updated_at ?? ""];
    return dela < vista || (!!dela && dela === vista && emCurso(item) && !emCurso(visto));
};

/**
 * O que é dito em voz alta quando algo da lista acaba de rodar. `vez` muda mesmo quando o texto se repete.
 * O mesmo item pode vir mais de uma vez, de consultas diferentes: vale o mais novo, por `updated_at`.
 * `aoTerminar` pode ser outra função a cada renderização.
 */
export function useAnuncioDoFim<T extends Rodada>(itens: T[], dizer: (item: T) => string, aoTerminar: () => void) {
    // O que está guardado também conta: quem volta de outra tela ouve, uma vez, o que terminou enquanto estava fora.
    const estavam = useRef(new Map<number, Rodada>());
    const [anuncio, setAnuncio] = useState({ vez: 0, texto: "" });
    const agora = useRef({ dizer, aoTerminar });
    agora.current = { dizer, aoTerminar };
    useEffect(() => {
        const terminaram = itens.filter((item) => {
            const visto = estavam.current.get(item.id);
            if (visto && eDeAntes(item, visto)) return false;
            estavam.current.set(item.id, item);
            return !!visto && emCurso(visto) && !emCurso(item);
        });
        if (terminaram.length === 0) return;
        // A fila anda da mais antiga para a mais nova.
        const texto = terminaram.sort((a, b) => a.id - b.id).map((item) => agora.current.dizer(item)).join(". ");
        setAnuncio(({ vez }) => ({ vez: vez + 1, texto }));
        agora.current.aoTerminar();
    }, [itens]);
    return anuncio;
}
