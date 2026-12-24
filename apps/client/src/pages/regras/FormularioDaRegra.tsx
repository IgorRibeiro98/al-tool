import { TriangleAlert } from "lucide-react";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Campo } from "@/components/razonete/Campo";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";
import { ELO } from "@/components/razonete/estilo";
import { Opcao } from "@/components/razonete/Opcao";
import { Button } from "@/components/ui/button";
import { explicarFalha } from "@/hooks/useNotas";
import { useSairSemSalvar } from "@/hooks/useSairSemSalvar";
import { cn } from "@/lib/utils";
import { NaoExiste } from "./SemRegra";
import { comGenero, esteTipo, type Gravada } from "./tipos";
import type { Campos, Formulario, Problema } from "./useFormulario";
import { nomeDaRegra } from "./useRegras";

/** Antes de salvar o que muda mais do que esta. As opções vão para `paraEnviar`; a primeira é a recomendada. */
export type PerguntaAoSalvar = { titulo: string; texto: ReactNode; opcoes: [OpcaoAoSalvar, OpcaoAoSalvar]; /** Muda quando muda o que a pessoa precisa saber. */ assinatura: string };
type OpcaoAoSalvar = { texto: string; escolha?: unknown };

type FormularioDaRegraProps<R extends Gravada, C extends Campos> = {
    form: Formulario<R, C>;
    /** Na ordem dos campos na tela: o primeiro recebe o foco. O nome vem antes, e já é conferido. */
    problemas?: Problema<C>[];
    /** Onde ela é usada. Só para a que já existe. */
    uso?: ReactNode;
    /** O que acontece com quem a usa, na pergunta de excluir. Uma função confere no banco antes de a pergunta abrir. */
    aoExcluir: string | (() => Promise<string>);
    /** Há quem não viva sem ela: não se oferece excluir, e a tela diz quem é. */
    presa?: boolean;
    /** Ao lado do nome, o que mais a descreve. */
    descricao?: ReactNode;
    /** Confere no banco se salvar muda mais do que esta. Nulo: só ela. "parar": ela mesma mudou, e a tela já diz. */
    antesDeSalvar?: () => Promise<PerguntaAoSalvar | "parar" | null>;
    /** Por que ela não existe mais, se não foi excluída. */
    sumiuPorque?: ReactNode;
    children?: ReactNode;
};

/** O que todo tipo de regra tem: título, Salvar e Excluir sempre à vista, o nome e, embaixo, o que é do tipo. */
export function FormularioDaRegra<R extends Gravada, C extends Campos>(props: FormularioDaRegraProps<R, C>) {
    const { form, problemas = [], uso, aoExcluir, presa, descricao, antesDeSalvar, sumiuPorque, children } = props;
    const { tipo, id, campos } = form;
    const [excluindo, setExcluindo] = useState(false);
    const [ditoAoExcluir, setDitoAoExcluir] = useState("");
    const pedirParaExcluir = async () => {
        const dito = typeof aoExcluir === "string" ? aoExcluir : await form.consultar(aoExcluir, `Não foi possível conferir quem usa ${esteTipo(tipo).toLowerCase()}, e nada foi excluído`);
        if (dito == null) return;
        setDitoAoExcluir(dito);
        setExcluindo(true);
    };

    const [pergunta, setPergunta] = useState<PerguntaAoSalvar | null>(null);
    const [perguntando, setPerguntando] = useState(false);
    const decidir = () => form.consultar(antesDeSalvar!, `Não foi possível conferir quem mais usa ${esteTipo(tipo).toLowerCase()}, e nada foi salvo`);
    const perguntarOuSeguir = async () => {
        const agora = await decidir();
        if (agora && agora !== "parar") {
            setPergunta(agora);
            setPerguntando(true);
        }
        return agora === null;
    };
    /** A resposta vale para o que a pessoa leu: se outra janela mudou isso enquanto ela lia, a pergunta é outra. */
    const responder = (qual: 0 | 1) => async () => {
        const agora = await decidir();
        if (agora === undefined || agora === "parar") return;
        if (agora && agora.assinatura !== pergunta!.assinatura) {
            setPergunta(agora);
            throw new Error("quem mais usa a chave mudou enquanto a pergunta estava aberta");
        }
        await form.gravar(agora?.opcoes[qual].escolha);
    };
    const perguntaAoSair = useSairSemSalvar(form.mudou);

    if (form.sumiu && !form.mudou) return <NaoExiste tipo={tipo} />;

    const existe = id != null && !form.sumiu;
    const nome = form.regra ? nomeDaRegra(form.regra, tipo) : `${comGenero(tipo, "Nov")} ${tipo.oQue}`;
    return (
        <>
            <form
                noValidate
                onSubmit={(e) => {
                    e.preventDefault();
                    void form.salvar(problemas, antesDeSalvar && perguntarOuSeguir);
                }}
                className="flex min-h-0 flex-1 flex-col text-sm"
            >
                <CabecalhoPagina
                    titulo={nome}
                    apoio={
                        <>
                            <p>{tipo.oQueFaz}</p>
                            {existe && uso && <p>{uso}</p>}
                        </>
                    }
                >
                    <div className="flex flex-col items-end">
                        <div className="flex gap-2.5">
                            {existe && !presa && (
                                <Button type="button" variant="outline" className="h-9 px-3 font-semibold" onClick={() => void pedirParaExcluir()}>
                                    Excluir
                                </Button>
                            )}
                            <Button type="submit" className="h-9 px-3 font-semibold">
                                Salvar
                            </Button>
                        </div>
                        <p role="status" className="mt-1 min-h-5 text-[13px] leading-5 text-muted-foreground">
                            {form.situacao}
                        </p>
                    </div>
                </CabecalhoPagina>
                {form.sumiu && (
                    <Recado>
                        {sumiuPorque ?? `${esteTipo(tipo)} foi ${comGenero(tipo, "excluíd")} em outra janela.`} Salvar cria {comGenero(tipo, "outr")} com o que está aqui.
                    </Recado>
                )}
                {form.mudouFora && form.mudou && (
                    <Recado>
                        {esteTipo(tipo)} foi {comGenero(tipo, "mudad")} em outra janela depois que você abriu. Salvar troca o que foi mudado lá pelo que está aqui.{" "}
                        <button type="button" onClick={form.usarGravada} className={cn(ELO, "min-h-7")}>
                            Descartar minhas mudanças
                        </button>
                    </Recado>
                )}
                {form.falha && <Recado erro>{form.falha}</Recado>}
                {/* `relative` prende aqui os campos escondidos do Radix, que são absolutos e esticariam a página. */}
                <div className="relative min-h-0 flex-1 overflow-y-auto pb-6">
                    <div className="mb-4 flex flex-wrap items-start gap-x-4 gap-y-3 px-5">
                        <div className="w-[300px] max-w-full">
                            <Campo {...form.ligar("nome", problemas)} rotulo="Nome" className="mt-0" valor={campos.nome} aoMudar={(nome) => form.mudar({ nome } as Partial<C>)} />
                        </div>
                        {descricao && <div className="min-w-[240px] flex-1">{descricao}</div>}
                    </div>
                    {children}
                </div>
            </form>
            {existe && <Excluir nome={nome} oQue={tipo.nome} aberto={excluindo} aoFechar={() => setExcluindo(false)} excluir={form.excluir} dito={ditoAoExcluir} />}
            <DialogoConfirmar
                aberto={perguntando}
                aoFechar={() => setPerguntando(false)}
                titulo={pergunta?.titulo ?? ""}
                manter="Cancelar"
                confirmar={pergunta?.opcoes[0].texto ?? ""}
                outro={pergunta ? { texto: pergunta.opcoes[1].texto, aoConfirmar: responder(1) } : undefined}
                icone={null}
                aoConfirmar={responder(0)}
            >
                {pergunta?.texto}
            </DialogoConfirmar>
            {perguntaAoSair}
        </>
    );
}

/** O que há a dizer sobre a regra inteira, sempre à vista. */
const Recado = ({ erro, children }: { erro?: boolean; children: ReactNode }) => (
    <div role={erro ? "alert" : "status"} className="mx-5 mb-3 flex shrink-0 gap-2 leading-5">
        <TriangleAlert aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", erro ? "text-marca-erro" : "text-marca-aviso")} />
        <p className="min-w-0 max-w-[75ch] [overflow-wrap:anywhere]">{children}</p>
    </div>
);

type ExcluirProps = { nome: string; oQue: string; aberto: boolean; aoFechar: () => void; excluir: () => Promise<void>; dito: string };

function Excluir({ nome, oQue, aberto, aoFechar, excluir, dito }: ExcluirProps) {
    const [falha, setFalha] = useState("");
    useLayoutEffect(() => {
        if (aberto) setFalha("");
    }, [aberto]);
    return (
        <DialogoConfirmar
            aberto={aberto}
            aoFechar={aoFechar}
            titulo={`Excluir ${nome}?`}
            confirmar={`Excluir ${oQue}`}
            aoConfirmar={async () => {
                setFalha("");
                try {
                    await excluir();
                } catch (erro) {
                    setFalha(explicarFalha("Não foi possível excluir", erro));
                    throw erro;
                }
            }}
        >
            <p>{dito}</p>
            {falha && (
                <p role="alert" className="mt-3 font-semibold [overflow-wrap:anywhere]">
                    {falha}
                </p>
            )}
        </DialogoConfirmar>
    );
}

/** Embaixo do T, nas regras que Nova conciliação oferece. */
export const RegraAtiva = ({ ativa, aoMudar }: { ativa: boolean; aoMudar: (ativa: boolean) => void }) => (
    <div className="mx-5 mt-3 max-w-[420px]">
        <Opcao nome="Regra ativa" detalhe={ativa ? "Aparece em Nova conciliação" : "Não aparece em Nova conciliação"} marcada={ativa} aoMudar={aoMudar} />
    </div>
);
