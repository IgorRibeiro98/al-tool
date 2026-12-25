import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { Button } from "@/components/ui/button";
import { useColunasDasBases } from "@/hooks/useBases";
import { explicarFalha, mensagemDoErro } from "@/hooks/useNotas";
import type { ColunaComOutroNome, NomeConfirmado } from "@/services/nomesService";
import { opcoesDeColuna } from "../regras/useLadoDaRegra";
import { CaminhosDasRegras } from "./CaminhosDasRegras";
import type { RegraQuePede } from "./faltas";
import { escolhidaPara, porConferir, tituloDoPainel, type GrupoDeNomes, type NomesEscolhidos } from "./nomes";
import { Problema } from "./Problema";

type PainelDosNomesProps = {
    /** `id` do título. */
    id: string;
    grupo: GrupoDeNomes;
    escolhidos: NomesEscolhidos;
    aoEscolher: (grupo: GrupoDeNomes, coluna: string, usar: string) => void;
    aoConfirmar: (confirmadas: NomeConfirmado[]) => Promise<void>;
    /** A escolhida em cada etapa. */
    regras: RegraQuePede[];
};

/** As colunas da planilha, sem as que o app criou. De mais de uma base, só as que todas têm. */
function useColunasDaPlanilha(ids: number[]) {
    const [primeira, ...outras] = useColunasDasBases(ids).map((q) => q.data);
    if (!primeira || outras.some((colunas) => !colunas)) return undefined;
    const emTodas = primeira.filter((c) => c.letra && outras.every((colunas) => colunas!.some((o) => o.sqlite_name === c.sqlite_name)));
    return opcoesDeColuna(emTodas);
}

/** As sugestões primeiro, com os exemplos; depois, o resto da planilha. */
function opcoesPara({ sugestoes, usar, tituloUsar }: ColunaComOutroNome, planilha: ReturnType<typeof opcoesDeColuna> = []) {
    const sugeridas = sugestoes.map((s) => ({
        valor: s.coluna,
        texto: planilha.find((o) => o.valor === s.coluna)?.texto ?? s.titulo,
        detalhe: s.exemplos.length > 0 && <span className="text-[13px]">{s.exemplos.join("; ")}</span>,
    }));
    const outras = planilha.filter((o) => !sugestoes.some((s) => s.coluna === o.valor));
    // As colunas ainda não chegaram, e a reconhecida já tem de aparecer.
    const reconhecida = usar && !planilha.some((o) => o.valor === usar) ? [{ valor: usar, texto: tituloUsar ?? usar }] : [];
    return [...sugeridas, ...reconhecida, ...outras];
}

/** O que mudou de nome numa base, para a pessoa conferir uma vez. Nada é usado sem ela confirmar. */
export function PainelDosNomes({ id, grupo, escolhidos, aoEscolher, aoConfirmar, regras }: PainelDosNomesProps) {
    const painel = useRef<HTMLDivElement>(null);
    const [tentou, setTentou] = useState(false);
    const planilha = useColunasDaPlanilha(grupo.bases.map((b) => b.id));
    const envio = useMutation({ mutationFn: aoConfirmar });

    const colunas = porConferir(grupo);
    const linhas = colunas.map((c) => {
        const opcoes = opcoesPara(c, planilha);
        const escolhida = escolhidaPara(grupo, c, escolhidos);
        // A escolhida antes pode ter saído da base, que foi lida de novo.
        const existe = !planilha || opcoes.some((o) => o.valor === escolhida);
        return { ...c, opcoes, valor: existe ? escolhida : "" };
    });
    const vazia = linhas.find((l) => !l.valor);

    // Depois de gravar, o painel sai da tela com o botão que tinha o foco: ele vai para a base.
    const enviou = useRef(false);
    useEffect(() => {
        const daBase = painel.current?.closest("li");
        return () => {
            if (enviou.current && document.activeElement === document.body) daBase?.querySelector<HTMLElement>("[role=checkbox]")?.focus();
        };
    }, []);

    const confirmar = () => {
        if (envio.isPending) return;
        if (vazia) {
            setTentou(true);
            painel.current?.querySelector<HTMLElement>("[data-foco] button")?.focus();
            return;
        }
        // Todas de uma vez: gravar só uma parte pode desfazer as reconhecidas.
        const confirmadas = grupo.bases.flatMap((b) => linhas.map((l) => ({ baseId: b.id, coluna: l.coluna, usar: l.valor })));
        enviou.current = true;
        envio.mutate(confirmadas, { onSuccess: () => setTentou(false) });
    };

    return (
        <div ref={painel} role="group" aria-labelledby={id} data-problema="" className="px-2.5 pb-3 pt-1.5">
            <p id={id} className="font-semibold leading-5 [overflow-wrap:anywhere]">
                {tituloDoPainel(grupo)}
            </p>
            {linhas.map((l) => {
                const reconhecida = l.situacao === "reconhecida";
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
                            aoEscolher={(usar) => {
                                envio.reset();
                                aoEscolher(grupo, l.coluna, usar);
                            }}
                            convite={l.papel === "valor" || l.papel === "soma" ? "Escolha a coluna de valor" : "Escolha a coluna"}
                            sumiu="Carregando"
                            recado={l.dinheiro && "dinheiro"}
                            erro={tentou && !l.valor ? "Escolha a coluna." : undefined}
                        />
                    </div>
                );
            })}
            {envio.isError && (
                <div role="alert" className="mt-2">
                    <Problema>{mensagemDoErro(envio.error) ?? explicarFalha("Não deu para saber se os nomes foram gravados", envio.error)}</Problema>
                </div>
            )}
            <div data-foco={vazia ? undefined : ""} className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                <Button
                    variant="outline"
                    type="button"
                    aria-disabled={envio.isPending}
                    onClick={confirmar}
                    className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50"
                >
                    Usar e lembrar
                </Button>
                <div>
                    <CaminhosDasRegras regras={regras.filter((r) => colunas.some((c) => c.regras.includes(r.tipo)))} sozinha="Corrigir a regra" />
                </div>
            </div>
        </div>
    );
}
