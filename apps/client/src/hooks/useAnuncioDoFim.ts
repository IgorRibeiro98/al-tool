import { useEffect, useRef, useState } from "react";

const EM_CURSO = ["PENDING", "RUNNING"];

type Rodada = { id: number; status: string };

/**
 * O que é dito em voz alta quando algo da lista acaba de rodar. `vez` muda mesmo quando o texto se repete.
 * `aoTerminar` pode ser outra função a cada renderização.
 */
export function useAnuncioDoFim<T extends Rodada>(itens: T[], dizer: (item: T) => string, aoTerminar: () => void) {
    // O que está guardado também conta: quem volta de outra tela ouve, uma vez, o que terminou enquanto estava fora.
    const estavam = useRef(new Map<number, string>());
    const [anuncio, setAnuncio] = useState({ vez: 0, texto: "" });
    const agora = useRef({ dizer, aoTerminar });
    agora.current = { dizer, aoTerminar };
    useEffect(() => {
        const antes = new Map(estavam.current);
        itens.forEach((item) => estavam.current.set(item.id, item.status));
        const terminaram = itens.filter((item) => !EM_CURSO.includes(item.status) && EM_CURSO.includes(antes.get(item.id) ?? ""));
        if (terminaram.length === 0) return;
        // A fila anda da mais antiga para a mais nova.
        const texto = terminaram.reverse().map((item) => agora.current.dizer(item)).join(". ");
        setAnuncio(({ vez }) => ({ vez: vez + 1, texto }));
        agora.current.aoTerminar();
    }, [itens]);
    return anuncio;
}
