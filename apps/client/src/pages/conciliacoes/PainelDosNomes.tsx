import { useRef, useState } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { Button } from "@/components/ui/button";
import type { NomeConfirmado } from "@/services/nomesService";
import { CaminhosDasRegras } from "./CaminhosDasRegras";
import { opcoesPara, useColunasDaPlanilha } from "./colunasDaPlanilha";
import type { RegraQuePede } from "./faltas";
import { useGravandoNomes } from "./gravandoNomes";
import { escolhidaPara, noPainel, porConferir, tituloDoPainel, type GrupoDeNomes, type NomesEscolhidos, type NomesRecusados } from "./nomes";
import { Problema } from "./Problema";
import { RecusaDosNomes } from "./RecusaDosNomes";
import { useFocoNaBase } from "./useFocoNaBase";

type PainelDosNomesProps = {
    /** `id` do título. */
    id: string;
    grupo: GrupoDeNomes;
    escolhidos: NomesEscolhidos;
    aoEscolher: (grupo: GrupoDeNomes, coluna: string, usar: string) => void;
    aoConfirmar: (confirmadas: NomeConfirmado[]) => Promise<void>;
    /** As bases com nomes por conferir na última vez em que a pessoa clicou em Conciliar. */
    cobradas: number[];
    /** As perguntas ainda são as de antes de a pessoa mudar uma base ou uma regra. */
    esperando: boolean;
    recusados: NomesRecusados | null;
    /** A escolhida em cada etapa. */
    regras: RegraQuePede[];
};

/** O que mudou de nome numa base, para a pessoa conferir uma vez. Nada é usado sem ela confirmar. */
export function PainelDosNomes({ id, grupo, escolhidos, aoEscolher, aoConfirmar, cobradas, esperando, recusados, regras }: PainelDosNomesProps) {
    const painel = useRef<HTMLDivElement>(null);
    const { planilha, letras, falha } = useColunasDaPlanilha(grupo.bases.map((b) => b.id));

    const colunas = porConferir(grupo);
    const linhas = colunas.map((c) => {
        const opcoes = opcoesPara(c, planilha, letras);
        const escolhida = escolhidaPara(grupo, c, escolhidos);
        // A escolhida antes pode ter saído da base, que foi lida de novo.
        const existe = !planilha || opcoes.some((o) => o.valor === escolhida);
        return { ...c, opcoes, valor: existe ? escolhida : "" };
    });
    const pedem = regras.filter((r) => colunas.some((c) => c.regras.includes(r.tipo)));
    // O que se disse sobre outras bases, colunas ou regras não vale para estas.
    const assunto = JSON.stringify([grupo.bases.map((b) => b.id), colunas.map((c) => c.coluna), pedem]);
    const [tentou, setTentou] = useState<string | null>(null);
    const gravando = useGravandoNomes();
    const recusa = recusados && noPainel(grupo, recusados) ? recusados : null;
    const cobrado = grupo.bases.some((b) => cobradas.includes(b.id));
    const vazia = linhas.find((l) => !l.valor);

    // Depois de gravar, o painel sai da tela com o botão que tinha o foco.
    const devolverFoco = useFocoNaBase(painel);
    const confirmar = () => {
        // Ainda não se sabe o que a regra e as bases de agora perguntam.
        if (gravando || esperando) return;
        if (vazia) {
            setTentou(assunto);
            painel.current?.querySelector<HTMLElement>("[data-foco] button")?.focus();
            return;
        }
        devolverFoco();
        // Todas de uma vez: gravar só uma parte pode desfazer as reconhecidas.
        void aoConfirmar(grupo.bases.flatMap((b) => linhas.map((l) => ({ baseId: b.id, coluna: l.coluna, usar: l.valor }))));
    };

    return (
        <div ref={painel} role="group" aria-labelledby={id} data-problema="" className="px-2.5 pb-3 pt-1.5">
            <p id={id} className="font-semibold leading-5 [overflow-wrap:anywhere]">
                {tituloDoPainel(grupo)}
            </p>
            {cobrado && (
                <div role="alert" className="mt-1.5">
                    <Problema>Confira os nomes {grupo.bases.length === 1 ? "desta base" : "destas bases"} antes de conciliar.</Problema>
                </div>
            )}
            {linhas.map((l, i) => {
                const reconhecida = l.situacao === "reconhecida";
                const letra = letras?.get(l.valor);
                return (
                    <div key={l.coluna} data-foco={l === vazia ? "" : undefined} className={reconhecida ? "mt-1" : "mt-2"}>
                        <CampoDeEscolha
                            rotulo={l.titulo}
                            className={
                                reconhecida
                                    ? "mt-0 grid grid-cols-2 items-baseline gap-x-3 [&>button]:mt-0 [&>button]:justify-self-start [&>button]:text-left [&>label]:[overflow-wrap:anywhere]"
                                    : "mt-0 [&>button]:mt-1 [&>label]:[overflow-wrap:anywhere]"
                            }
                            comoElo={reconhecida}
                            valor={l.valor}
                            opcoes={l.opcoes}
                            aoEscolher={(usar) => aoEscolher(grupo, l.coluna, usar)}
                            convite={l.papel === "valor" || l.papel === "soma" ? "Escolha a coluna de valor" : "Escolha a coluna"}
                            sumiu={falha ? "Não carregou" : "Carregando"}
                            desabilitado={gravando}
                            // Uma vez só: é a mesma para todos os campos.
                            falha={i === 0 ? falha : undefined}
                            recado={
                                l.semTitulo ? (
                                    <>
                                        {l.dinheiro && <p>dinheiro</p>}
                                        <p>
                                            Na regra, esta coluna não tem título.{" "}
                                            {!l.valor
                                                ? "Escolha a certa pela letra dela na planilha."
                                                : `Confira se nesta base ela é ${letra ? `a coluna ${letra} da planilha` : "a mesma"}.`}
                                        </p>
                                    </>
                                ) : (
                                    l.dinheiro && "dinheiro"
                                )
                            }
                            erro={(cobrado || tentou === assunto) && !l.valor ? "Escolha a coluna." : undefined}
                        />
                    </div>
                );
            })}
            {recusa && <RecusaDosNomes erro={recusa.erro} className="mt-2" />}
            <div data-foco={vazia ? undefined : ""} className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                <Button
                    variant="outline"
                    type="button"
                    aria-disabled={gravando || esperando}
                    onClick={confirmar}
                    className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50"
                >
                    Usar e lembrar
                </Button>
                <div>
                    <CaminhosDasRegras regras={pedem} sozinha="Corrigir a regra" />
                </div>
            </div>
        </div>
    );
}
