import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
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
};

/** Os outros nomes com que as bases trazem uma coluna, cada um com o seu Remover. */
export function OutrosNomes({ nomes, lado, coluna, focarCampo }: OutrosNomesProps) {
    // A linha sai assim que o app responde, sem esperar a lista nova. Um nome confirmado de novo tem outro id.
    const [removidos, setRemovidos] = useState<number[]>([]);
    const ficaram = nomesDaColuna(nomes, lado.lado, coluna).filter(({ id }) => !removidos.includes(id));
    if (ficaram.length === 0) return null;
    return (
        <ul className="text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {ficaram.map((nome) => (
                <Linha
                    key={nome.id}
                    nome={nome}
                    daColuna={lado.nomeDaColuna(coluna)}
                    focarCampo={focarCampo}
                    aoRemover={() => setRemovidos((antes) => [...antes, nome.id])}
                />
            ))}
        </ul>
    );
}

type LinhaProps = { nome: OutroNome; daColuna: string; focarCampo: () => void; aoRemover: () => void };

function Linha({ nome, daColuna, focarCampo, aoRemover }: LinhaProps) {
    const cache = useQueryClient();
    const id = useId();
    const botao = useRef<HTMLButtonElement>(null);
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const emCurso = useRef(false);
    const [removendo, setRemovendo] = useState(false);
    const [falha, setFalha] = useState("");

    const remover = async () => {
        if (emCurso.current) return;
        emCurso.current = true;
        setRemovendo(true);
        setFalha("");
        try {
            await esquecerNome(nome.id);
        } catch (erro) {
            // O que já não existe é o que se queria: outra janela o removeu, ou a resposta de antes se perdeu.
            if (!naoExiste(erro)) {
                emCurso.current = false;
                setRemovendo(false);
                setFalha(explicarFalha("Não foi possível remover", erro));
                return;
            }
        }
        // Quem já foi para outro lugar não é trazido de volta.
        if (document.activeElement === botao.current || document.activeElement === document.body) focarCampo();
        aoRemover();
        // Outras regras e chaves podem ter o mesmo nome.
        for (const { chave } of TIPOS) void cache.invalidateQueries({ queryKey: [chave] });
        esquecerConferencias(cache);
    };

    return (
        <li>
            <span id={id}>{tambemAceita(nome)}</span>{" "}
            <Acao
                ref={botao}
                aria-label={`Remover ${nome.titulo || "a coluna sem título"} de ${daColuna}`}
                aria-describedby={id}
                aria-disabled={removendo || undefined}
                className="-ml-1 text-foreground aria-disabled:cursor-default aria-disabled:opacity-50"
                onClick={() => void remover()}
            >
                Remover
            </Acao>
            {falha && (
                <p role="alert" className="text-foreground">
                    {falha}
                </p>
            )}
        </li>
    );
}
