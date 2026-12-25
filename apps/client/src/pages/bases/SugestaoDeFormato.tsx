import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ELO } from "@/components/razonete/estilo";
import { useBasesQuery } from "@/hooks/useBases";
import { naoExiste, retry } from "@/hooks/useNotas";
import { rotuloDaBase } from "@/lib/bases";
import { naoCriou } from "@/lib/envio";
import { chaveDoPeriodo } from "@/lib/periodo";
import { cn } from "@/lib/utils";
import { getBaseParecida } from "@/services/baseService";
import { useFocoNaBase } from "../conciliacoes/useFocoNaBase";
import { esquecerConferencias } from "../conciliacoes/useNomes";
import { chaveDaParecida, COPIA_DE_FORMATO, esquecerCopias, MarcasNaoPassaram, porQueNaoTrocou, quantasMudaram, usarFormatoDe } from "./formato";
import { MensagemDaBase } from "./MensagemDaBase";
import { usePedidos } from "./usePedidos";
import { atualizarBase } from "./usePlanilha";

type Parecida = Pick<Base, "id" | "nome" | "periodo">;

type SugestaoDeFormatoProps = {
    /** Já lida. */
    base: Base;
    /** As margens, que só existem quando há algo a mostrar. */
    className?: string;
    /** Por ora, o clique não faz nada. */
    travada?: boolean;
    /** Marcas de dinheiro podem ter passado para esta base, também depois de a sugestão sair da tela. */
    aoMudar?: (baseId: number) => void;
};

/** A base de que copiar as marcas de dinheiro, se o app achou uma. Nada é copiado sem a pessoa clicar. */
export function SugestaoDeFormato({ base, className, travada, aoMudar }: SugestaoDeFormatoProps) {
    const cache = useQueryClient();
    const chave = chaveDaParecida(base.id);
    const { data: bases } = useBasesQuery();
    const { reference_base_id: referencia } = base;
    // A referência que foi excluída conta como nenhuma.
    const semReferencia = !referencia || (!!bases && !bases.some((b) => b.id === referencia));
    const { data } = useQuery({
        queryKey: chave,
        queryFn: async () => (await getBaseParecida(base.id)).data.data,
        enabled: semReferencia,
        retry,
    });
    const sugestao = semReferencia ? data : null;

    const { pedidos, pedir, emCurso } = usePedidos<Parecida, number>(base.id, COPIA_DE_FORMATO, {
        // Pela metade, o servidor não sugere mais: só esta falha diz que as marcas não passaram.
        guardar: true,
        fazer: async ({ id }) => {
            try {
                const quantas = await usarFormatoDe(base.id, id);
                // Se a pergunta de novo falhar, a sugestão já atendida não pode voltar.
                cache.setQueryData(chave, null);
                esquecerCopias(cache, base.id);
                if (quantas > 0) aoMudar?.(base.id);
                return quantas;
            } catch (erro) {
                if (erro instanceof MarcasNaoPassaram && !naoCriou(erro)) aoMudar?.(base.id);
                throw erro;
            } finally {
                esquecerConferencias(cache);
                await atualizarBase(cache, base.id);
            }
        },
    });
    // Quem sai da tela já viu o resultado.
    useEffect(() => () => esquecerCopias(cache, base.id, "success"), [cache, base.id]);
    const ultimo = pedidos.at(-1);
    // O que já tinha terminado quando esta tela abriu é notícia velha, menos a cópia que ficou pela metade.
    const [velho] = useState(ultimo?.estado === "pending" ? undefined : ultimo?.id);
    const copiando = ultimo?.estado === "pending";
    const falhou = ultimo?.estado === "error";
    // Lida de novo com a referência já gravada, a base recebeu as marcas na leitura. Se a resposta de quando ela foi
    // gravada se perdeu, não dá para concluir isso, e o aviso fica.
    const jaRecebeu = falhou && ultimo.erro instanceof MarcasNaoPassaram && base.leituras > ultimo.erro.leituras;
    /** A referência já está gravada, mas falta copiar as marcas. */
    const pelaMetade = falhou && !jaRecebeu && referencia === ultimo.pedido.id && !semReferencia;
    const parecida = copiando || pelaMetade ? ultimo.pedido : sugestao;
    const novo = !!ultimo && ultimo.id !== velho;
    const falha = falhou && !jaRecebeu && (novo || pelaMetade) ? porQueNaoTrocou(ultimo.erro) : null;
    // Se a base voltou a ficar sem formato, vale a sugestão de agora.
    const resultado = ultimo?.estado === "success" && novo && !parecida ? quantasMudaram(ultimo.resposta!) : null;

    return (
        <div className={cn("text-sm", (parecida || falha || resultado) && className)}>
            {parecida && (
                <Sugestao
                    parecida={parecida}
                    copiando={copiando}
                    travada={travada}
                    aoUsar={() => {
                        if (!emCurso()) pedir(parecida);
                    }}
                />
            )}
            {/* Sempre na tela: o leitor só anuncia o que entra num lugar que ele já conhecia. */}
            <div role="status">{resultado && <p className="leading-5">{resultado}</p>}</div>
            {falha && (
                <div role="alert">
                    <MensagemDaBase grave>{falha}</MensagemDaBase>
                </div>
            )}
        </div>
    );
}

type SugestaoProps = { parecida: Parecida; copiando: boolean; travada?: boolean; aoUsar: () => void };

/** À parte, para devolver o foco quando o botão sai da tela. */
function Sugestao({ parecida, copiando, travada, aoUsar }: SugestaoProps) {
    const id = useId();
    const raiz = useRef<HTMLDivElement>(null);
    const devolverFoco = useFocoNaBase(raiz, true);
    const parado = copiando || travada;
    const periodoChave = chaveDoPeriodo(parecida.periodo ?? "");
    return (
        <div ref={raiz} className="flex flex-wrap items-baseline gap-x-3">
            <p id={id} className="min-w-0 leading-5 [overflow-wrap:anywhere]">
                Tem as mesmas colunas de {rotuloDaBase({ ...parecida, periodoChave })}.
            </p>
            <button
                type="button"
                aria-describedby={id}
                aria-disabled={parado || undefined}
                onClick={() => {
                    if (parado) return;
                    devolverFoco();
                    aoUsar();
                }}
                className={cn(ELO, "inline-flex min-h-7 shrink-0 items-center gap-1.5 aria-disabled:cursor-default aria-disabled:opacity-50")}
            >
                Usar o formato dela
                {copiando && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
            </button>
        </div>
    );
}
