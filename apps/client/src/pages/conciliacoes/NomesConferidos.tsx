import { useEffect, useRef, useState } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";
import type { ColunaComOutroNome, NomeConfirmado } from "@/services/nomesService";
import { opcoesPara, useColunasDaPlanilha } from "./colunasDaPlanilha";
import { jaConferidas, recusaDe, tituloDosConferidos, type GrupoDeNomes, type NomesRecusados } from "./nomes";
import { RecusaDosNomes } from "./RecusaDosNomes";
import { useFocoNaBase } from "./useFocoNaBase";

type NomesConferidosProps = {
    /** `id` da frase. */
    id: string;
    grupo: GrupoDeNomes;
    aoTrocar: (confirmadas: NomeConfirmado[]) => Promise<void>;
    /** As respostas ainda são as de antes de a pessoa mudar uma base ou uma regra. */
    esperando: boolean;
    /** Há nomes sendo gravados, destas bases ou de outras. */
    gravando: boolean;
    recusados: NomesRecusados | null;
};

const BOTAO = cn(ELO, "inline-flex min-h-7 shrink-0 items-center aria-disabled:cursor-default aria-disabled:opacity-50");

/** O que alguém já confirmou nesta base, numa linha que se abre para corrigir. */
export function NomesConferidos({ id, grupo, ...daLinha }: NomesConferidosProps) {
    const [aberta, setAberta] = useState(false);
    const colunas = jaConferidas(grupo);
    const tem = colunas.length > 0;
    return (
        <div className={cn(tem && "px-2.5 pb-3 pt-1.5")}>
            <div className="flex flex-wrap items-baseline gap-x-3">
                {/* Sempre na tela: o leitor só anuncia o que entra num lugar que ele já conhecia. */}
                <p id={id} role="status" className="min-w-0 leading-5 [overflow-wrap:anywhere]">
                    {tem && tituloDosConferidos(grupo)}
                </p>
                {tem && (
                    <button
                        type="button"
                        data-ver=""
                        aria-expanded={aberta}
                        aria-controls={aberta ? `${id}-lista` : undefined}
                        aria-describedby={id}
                        onClick={() => setAberta(!aberta)}
                        className={BOTAO}
                    >
                        Ver
                    </button>
                )}
            </div>
            {tem && aberta && (
                <ul id={`${id}-lista`} className="mt-1 space-y-1">
                    {colunas.map((c) => (
                        <NomeConferido key={c.coluna} id={`${id}-${c.coluna}`} coluna={c} grupo={grupo} {...daLinha} />
                    ))}
                </ul>
            )}
        </div>
    );
}

function NomeConferido({ id, coluna, grupo, aoTrocar, esperando, gravando, recusados }: NomesConferidosProps & { coluna: ColunaComOutroNome }) {
    const linha = useRef<HTMLLIElement>(null);
    const botao = useRef<HTMLButtonElement>(null);
    const [trocando, setTrocando] = useState(false);
    // O campo sai da tela com o foco: ele volta para o Trocar que o abriu.
    const abriu = useRef(false);
    useEffect(() => {
        if (abriu.current && !trocando) botao.current?.focus();
        abriu.current = trocando;
    }, [trocando]);
    // A coluna trocada pode mudar de lugar, ou voltar a ser uma pergunta.
    const devolverFoco = useFocoNaBase(linha);
    const parado = esperando || gravando;
    const recusa = recusaDe(grupo, [coluna], recusados);

    const trocar = (usar: string) => {
        if (parado) return;
        setTrocando(false);
        devolverFoco();
        void aoTrocar(grupo.bases.map((b) => ({ baseId: b.id, coluna: coluna.coluna, usar })));
    };

    return (
        <li ref={linha}>
            {trocando ? (
                <CampoDaTroca coluna={coluna} grupo={grupo} desabilitado={parado} aoEscolher={trocar} aoDesistir={() => setTrocando(false)} />
            ) : (
                <div className="flex items-baseline justify-between gap-x-3">
                    {/* Com o foco no Trocar, o leitor só fica sabendo que a coluna mudou se a frase for anunciada. */}
                    <span id={id} aria-live="polite" className="min-w-0 leading-5 [overflow-wrap:anywhere]">
                        {coluna.tituloUsar ?? coluna.usar} no lugar de {coluna.titulo}
                    </span>
                    <button
                        ref={botao}
                        type="button"
                        aria-label={`Trocar a coluna de ${coluna.titulo}`}
                        aria-describedby={id}
                        aria-disabled={parado}
                        onClick={() => !parado && setTrocando(true)}
                        className={BOTAO}
                    >
                        Trocar
                    </button>
                </div>
            )}
            {recusa && <RecusaDosNomes erro={recusa.erro} className="mt-1" />}
        </li>
    );
}

type CampoDaTrocaProps = {
    coluna: ColunaComOutroNome;
    grupo: GrupoDeNomes;
    desabilitado: boolean;
    aoEscolher: (usar: string) => void;
    aoDesistir: () => void;
};

/** À parte, para as colunas da base só serem pedidas quando alguém vai trocar. */
function CampoDaTroca({ coluna, grupo, desabilitado, aoEscolher, aoDesistir }: CampoDaTrocaProps) {
    const { planilha, falha } = useColunasDaPlanilha(grupo.bases.map((b) => b.id));
    const campo = useRef<HTMLButtonElement>(null);
    const falhou = !!falha;
    // Ao abrir, sai o Trocar que tinha o foco; ao tentar de novo, o botão da falha.
    useEffect(() => {
        if (document.activeElement === document.body) campo.current?.focus();
    }, [falhou]);
    return (
        <div
            className="pb-1"
            onKeyDown={(e) => {
                // O primeiro Esc é da lista, se ela está aberta.
                if (e.key !== "Escape" || e.defaultPrevented) return;
                e.preventDefault();
                aoDesistir();
            }}
        >
            <CampoDeEscolha
                rotulo={coluna.titulo}
                className="mt-0 [&>button]:mt-1 [&>label]:[overflow-wrap:anywhere]"
                valor={coluna.usar ?? ""}
                opcoes={opcoesPara(coluna, planilha)}
                aoEscolher={aoEscolher}
                refCampo={campo}
                desabilitado={desabilitado}
                falha={falha}
                recado={coluna.dinheiro && "dinheiro"}
            />
            <button type="button" onClick={aoDesistir} className={BOTAO}>
                Cancelar
            </button>
        </div>
    );
}
