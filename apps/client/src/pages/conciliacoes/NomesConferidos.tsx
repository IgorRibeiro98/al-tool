import { forwardRef, useEffect, useRef, useState, type ComponentProps } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ELO } from "@/components/razonete/estilo";
import { cn } from "@/lib/utils";
import type { ColunaComOutroNome, NomeConfirmado } from "@/services/nomesService";
import { opcoesPara, useColunasDaPlanilha } from "./colunasDaPlanilha";
import { useGravandoNomes } from "./gravandoNomes";
import { jaConferidas, naLinha, tituloDosConferidos, type GrupoDeNomes, type NomesRecusados } from "./nomes";
import { RecusaDosNomes } from "./RecusaDosNomes";
import { useFocoNaBase } from "./useFocoNaBase";

type NomesConferidosProps = {
    /** `id` da frase. */
    id: string;
    grupo: GrupoDeNomes;
    /** `daLinha`: a coluna em que se clicou, onde aparece a recusa. */
    aoTrocar: (confirmadas: NomeConfirmado[], daLinha: string) => Promise<void>;
    /** As respostas ainda são as de antes de a pessoa mudar uma base ou uma regra. */
    esperando: boolean;
    recusados: NomesRecusados | null;
};

/** Travado, não perde o foco. Todos travam enquanto se gravam nomes. */
const Botao = forwardRef<HTMLButtonElement, ComponentProps<"button"> & { travado?: boolean }>(({ travado, onClick, ...resto }, ref) => {
    const parado = useGravandoNomes() || travado;
    return (
        <button
            ref={ref}
            type="button"
            {...resto}
            aria-disabled={parado || undefined}
            onClick={parado ? undefined : onClick}
            className={cn(ELO, "inline-flex min-h-7 shrink-0 items-center aria-disabled:cursor-default aria-disabled:opacity-50")}
        />
    );
});
Botao.displayName = "Botao";

/** O que alguém já confirmou nesta base, numa linha que se abre para corrigir. */
export function NomesConferidos({ id, grupo, ...daLinha }: NomesConferidosProps) {
    const [aberta, setAberta] = useState(false);
    const colunas = jaConferidas(grupo);
    const tem = colunas.length > 0;
    // A recusa não pode ficar escondida.
    const recusada = daLinha.recusados && naLinha(grupo, daLinha.recusados) ? daLinha.recusados : null;
    useEffect(() => {
        if (recusada) setAberta(true);
    }, [recusada]);
    return (
        <div className={cn(tem && "px-2.5 pb-3 pt-1.5")}>
            <div className="flex flex-wrap items-baseline gap-x-3">
                {/* Sempre na tela: o leitor só anuncia o que entra num lugar que ele já conhecia. */}
                <p id={id} role="status" className="min-w-0 leading-5 [overflow-wrap:anywhere]">
                    {tem && tituloDosConferidos(grupo)}
                </p>
                {tem && (
                    <Botao
                        data-ver=""
                        aria-expanded={aberta}
                        aria-controls={aberta ? `${id}-lista` : undefined}
                        aria-describedby={id}
                        onClick={() => setAberta(!aberta)}
                    >
                        Ver
                    </Botao>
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

function NomeConferido({ id, coluna, grupo, aoTrocar, esperando, recusados }: NomesConferidosProps & { coluna: ColunaComOutroNome }) {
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
    const parado = useGravandoNomes() || esperando;
    const recusa = recusados && naLinha(grupo, recusados) === coluna ? recusados : null;

    /** `novas`: {coluna da regra: a da base}. */
    const trocar = (novas: Record<string, string>) => {
        if (parado) return;
        setTrocando(false);
        botao.current?.focus();
        devolverFoco();
        const confirmadas = grupo.bases.flatMap((b) => Object.entries(novas).map(([qual, usar]) => ({ baseId: b.id, coluna: qual, usar })));
        void aoTrocar(confirmadas, coluna.coluna);
    };
    // Duas trocadas entre si não se corrigem uma de cada vez: a coluna certa ainda é da outra.
    const recusadas = recusa && (recusa.erro as { response?: { status?: number } }).response?.status === 400 ? recusa.confirmadas : [];
    const pedida = recusadas.every((r) => r.coluna === coluna.coluna) ? recusadas[0]?.usar : undefined;
    const dona = pedida && jaConferidas(grupo).find((c) => c !== coluna && c.usar === pedida);

    return (
        <li ref={linha}>
            {trocando ? (
                <CampoDaTroca coluna={coluna} grupo={grupo} desabilitado={parado} aoEscolher={(usar) => trocar({ [coluna.coluna]: usar })} aoDesistir={() => setTrocando(false)} />
            ) : (
                <div className="flex items-baseline justify-between gap-x-3">
                    {/* Com o foco no Trocar, o leitor só fica sabendo que a coluna mudou se a frase for anunciada. */}
                    <span id={id} aria-live="polite" className="min-w-0 leading-5 [overflow-wrap:anywhere]">
                        {coluna.tituloUsar ?? coluna.usar} no lugar de {coluna.titulo}
                    </span>
                    <Botao
                        ref={botao}
                        aria-label={`Trocar a coluna de ${coluna.titulo}`}
                        aria-describedby={id}
                        travado={esperando}
                        onClick={() => setTrocando(true)}
                    >
                        Trocar
                    </Botao>
                </div>
            )}
            {recusa && <RecusaDosNomes erro={recusa.erro} className="mt-1" />}
            {dona && (
                <Botao travado={esperando} onClick={() => trocar({ [coluna.coluna]: pedida, [dona.coluna]: coluna.usar! })}>
                    Trocar uma pela outra
                </Botao>
            )}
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
    const { planilha, letras, falha } = useColunasDaPlanilha(grupo.bases.map((b) => b.id));
    const campo = useRef<HTMLButtonElement>(null);
    const gravando = useGravandoNomes();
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
                if (e.key !== "Escape" || e.defaultPrevented || gravando) return;
                e.preventDefault();
                aoDesistir();
            }}
        >
            <CampoDeEscolha
                rotulo={coluna.titulo}
                className="mt-0 [&>button]:mt-1 [&>label]:[overflow-wrap:anywhere]"
                valor={coluna.usar ?? ""}
                opcoes={opcoesPara(coluna, planilha, letras)}
                aoEscolher={aoEscolher}
                refCampo={campo}
                desabilitado={desabilitado}
                falha={falha}
                recado={coluna.dinheiro && "dinheiro"}
            />
            <Botao onClick={aoDesistir}>Cancelar</Botao>
        </div>
    );
}
