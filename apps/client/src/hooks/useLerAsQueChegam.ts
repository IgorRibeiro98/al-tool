import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { prontaParaLer } from "@/lib/bases";
import { ingestBase } from "@/services/baseService";
import { basesQueryKey } from "./useBases";
import { naoExiste } from "./useNotas";
import { useLeituraAutomatica } from "./usePreferencias";

/**
 * Manda ler cada base que chega, uma vez. Só no LeitorAutomatico: em dois lugares, seriam dois pedidos. Entre duas
 * janelas abertas, quem impede a segunda leitura é o servidor: a lista desta pode estar velha.
 */
export function useLerAsQueChegam(bases: Base[] | undefined) {
    const cache = useQueryClient();
    const [ligada, mudarLigada] = useLeituraAutomatica();
    const enviadas = useRef(new Set<number>());
    const espera = useRef<number[]>([]);
    const enviando = useRef(false);

    useEffect(() => {
        // Na ordem em que chegaram. Refeita a cada mudança: o envio em curso segue por ela, e para se ela esvazia.
        const prontas = ligada && bases ? bases.filter((b) => prontaParaLer(b) && !enviadas.current.has(b.id)) : [];
        espera.current = prontas.map((b) => b.id).sort((x, y) => x - y);
        if (enviando.current || espera.current.length === 0) return;

        const enviar = async () => {
            enviando.current = true;
            // Uma de cada vez: se o app não responde, a primeira falha basta para saber.
            for (let id = espera.current.shift(); id !== undefined; id = espera.current.shift()) {
                enviadas.current.add(id);
                try {
                    await ingestBase(id, { automatica: true });
                } catch (erro) {
                    if (naoExiste(erro)) continue; // outra janela a excluiu: ela sai na atualização do fim
                    console.error("Mandar ler a base falhou", erro);
                    enviadas.current.delete(id); // ligada de novo, tenta outra vez
                    espera.current = [];
                    mudarLigada(false);
                    toast.error(
                        'A opção "Ler arquivos assim que chegam" foi desligada depois de uma falha. Para ligar de novo, vá em Preferências.',
                    );
                }
            }
            enviando.current = false;
            await cache.invalidateQueries({ queryKey: basesQueryKey });
        };
        void enviar();
    }, [bases, ligada, mudarLigada, cache]);
}
