import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { explicarFalha, naoExiste } from "@/hooks/useNotas";
import { esquecerNome } from "@/services/nomesService";
import { esquecerConferencias } from "../conciliacoes/useNomes";
import { Acao } from "./CamposDaRegra";
import { nomesDaColuna, tambemAceita } from "./textos";
import { TIPOS } from "./tipos";
import type { LadoDaRegra } from "./useLadoDaRegra";

type OutrosNomesProps = {
    /** Os da regra ou da chave, de todas as colunas. */
    nomes?: OutroNome[];
    lado: LadoDaRegra;
    /** O nome interno. */
    coluna: string;
    /** Leva o foco ao campo da coluna: a linha que tinha o foco saiu. */
    focarCampo: () => void;
    /** Leva o foco ao campo da base, para quando o da coluna está desabilitado: é a base que falta. */
    focarBase?: () => void;
};

/** Os pedidos moram no cache, e não na linha: quem sai e volta encontra o que está em curso e o que já saiu. */
const REMOCOES = ["removerNome"];
type Remocao = { pedido: number; nome: number; estado: string; erro: unknown };

/** Os outros nomes com que as bases trazem uma coluna, cada um com o seu Remover. */
export function OutrosNomes({ nomes, lado, coluna, focarCampo, focarBase }: OutrosNomesProps) {
    /** Da mais velha à mais nova. */
    const remocoes = useMutationState<Remocao>({
        filters: { mutationKey: REMOCOES },
        select: ({ mutationId, state }) => ({ pedido: mutationId, nome: state.variables as number, estado: state.status, erro: state.error }),
    });
    // A linha sai assim que o app responde, sem esperar a lista nova. Um nome confirmado de novo tem outro id.
    const ficaram = nomesDaColuna(nomes, lado.lado, coluna).filter(({ id }) => !remocoes.some((r) => r.nome === id && r.estado === "success"));

    const lista = useRef<HTMLUListElement>(null);
    const antes = useRef(ficaram);
    // Antes de a linha sair: depois, o foco dela já se perdeu.
    const tinhaFoco = !!lista.current?.contains(document.activeElement);
    useLayoutEffect(() => {
        const lugar = antes.current.findIndex(({ id }) => !ficaram.some((n) => n.id === id));
        antes.current = ficaram;
        const perdido = () => document.activeElement === document.body;
        if (lugar < 0 || !tinhaFoco || !perdido()) return;
        focarCampo();
        if (!perdido()) return;
        const outros = lista.current?.querySelectorAll("button") ?? [];
        if (outros.length > 0) outros[Math.min(lugar, outros.length - 1)].focus();
        else focarBase?.();
    });

    if (ficaram.length === 0) return null;
    return (
        <ul ref={lista} className="text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {ficaram.map((nome) => (
                <Linha key={nome.id} nome={nome} daColuna={lado.nomeDaColuna(coluna)} remocao={remocoes.filter((r) => r.nome === nome.id).at(-1)} />
            ))}
        </ul>
    );
}

/** `remocao`: a última que se pediu deste nome. */
function Linha({ nome, daColuna, remocao }: { nome: OutroNome; daColuna: string; remocao?: Remocao }) {
    const cache = useQueryClient();
    const id = useId();
    // A que falhou numa visita anterior já foi dita nela.
    const [jaDita] = useState(remocao?.estado === "error" ? remocao.pedido : null);
    const mutationKey = [...REMOCOES, nome.id];
    const { mutate } = useMutation({
        mutationKey,
        mutationFn: async (qual: number) => {
            try {
                await esquecerNome(qual);
            } catch (erro) {
                // O que já não existe é o que se queria: outra janela o removeu, ou a resposta de antes se perdeu.
                if (!naoExiste(erro)) throw erro;
            }
        },
        onSuccess: () => {
            // Outras regras e chaves podem ter o mesmo nome.
            for (const { chave } of TIPOS) void cache.invalidateQueries({ queryKey: [chave] });
            esquecerConferencias(cache);
        },
    });
    const remover = () => {
        // Na hora: o segundo clique de um duplo vem antes de a tela saber do primeiro.
        if (!cache.getMutationCache().find({ mutationKey, status: "pending" })) mutate(nome.id);
    };

    return (
        <li>
            <span id={id}>{tambemAceita(nome)}</span>{" "}
            <Acao
                aria-label={`Remover ${nome.titulo || "a coluna sem título"} de ${daColuna}`}
                aria-describedby={id}
                aria-disabled={remocao?.estado === "pending" || undefined}
                className="-ml-1 text-foreground aria-disabled:cursor-default aria-disabled:opacity-50"
                onClick={remover}
            >
                Remover
            </Acao>
            {remocao?.estado === "error" && remocao.pedido !== jaDita && (
                <p role="alert" className="text-foreground">
                    {explicarFalha("Não foi possível remover", remocao.erro)}
                </p>
            )}
        </li>
    );
}
