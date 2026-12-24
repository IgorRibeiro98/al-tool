import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, mensagemDoErro } from "@/hooks/useNotas";
import { createBases } from "@/services/baseService";
import { arquivoCitado, montarEnvio, type ParaImportar } from "./paraImportar";

/** O navegador se recusa a ler um arquivo que mudou no disco depois de escolhido. Basta um byte, para não carregar um grande inteiro. */
const dariaParaLer = (arquivo: File) =>
    new Promise<boolean>((responder) => {
        const leitor = new FileReader();
        leitor.addEventListener("load", () => responder(true));
        leitor.addEventListener("error", () => responder(false));
        // O apagado diz que tem tamanho 0, e um pedaço dele se deixaria ler, vazio.
        leitor.readAsArrayBuffer(arquivo.size > 0 ? arquivo.slice(0, 1) : arquivo);
    });

type Recusa = { mensagem: string; ids?: number[] };

async function explicar(erro: unknown, itens: ParaImportar[]): Promise<Recusa> {
    const motivo = mensagemDoErro(erro);
    const citado = motivo && arquivoCitado(motivo, itens);
    if (citado) return { mensagem: motivo, ids: [citado.id] };
    // Para quem envia, o arquivo que não pôde ser lido também chega como falta de resposta do servidor.
    if (!(erro as { response?: unknown }).response) {
        const legiveis = await Promise.all(itens.map((i) => dariaParaLer(i.arquivo)));
        const ids = itens.filter((_, i) => !legiveis[i]).map((i) => i.id);
        if (ids.length > 0) return { mensagem: "O arquivo mudou ou saiu do lugar depois de solto aqui. Tire-o e solte de novo.", ids };
    }
    return { mensagem: naoForam(itens, erro) };
}

const naoForam = (itens: ParaImportar[], erro: unknown) =>
    explicarFalha(itens.length === 1 ? "A base não foi importada" : "As bases não foram importadas", erro);

/** Manda os arquivos uma vez só e, quando dá certo, leva a Bases: lá, a leitura deles começa sozinha. */
export function useEnvioDeBases(aoRecusar: (recusa: Recusa) => void) {
    const cache = useQueryClient();
    const navegar = useNavigate();
    const [enviando, setEnviando] = useState(false);
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const travado = useRef(false);
    const naTela = useRef(true);
    useEffect(() => {
        naTela.current = true;
        return () => {
            naTela.current = false;
        };
    }, []);

    const enviar = async (itens: ParaImportar[]) => {
        if (travado.current) return;
        travado.current = true;
        setEnviando(true);
        try {
            await createBases(montarEnvio(itens));
        } catch (erro) {
            // O motivo pode ser o que mudou em outra janela, como a base de referência excluída.
            void cache.invalidateQueries({ queryKey: basesQueryKey });
            if (!naTela.current) return void toast.error(naoForam(itens, erro));
            const recusa = await explicar(erro, itens);
            travado.current = false;
            setEnviando(false);
            return aoRecusar(recusa);
        }
        void cache.invalidateQueries({ queryKey: basesQueryKey });
        if (naTela.current) navegar("/bases");
    };
    return { enviando, enviar };
}
