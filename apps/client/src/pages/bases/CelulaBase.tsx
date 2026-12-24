import { FileText, RefreshCw, Trash2 } from "lucide-react";
import { useId, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { ELO } from "@/components/razonete/estilo";
import { MenuAcoes } from "@/components/razonete/MenuAcoes";
import { Button } from "@/components/ui/button";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { falhaDaLeitura, falhaDaReleitura, linhasDaBase, nomeDaBase, quantasLinhas } from "@/lib/bases";
import { cn } from "@/lib/utils";
import type { Leitura } from "./leitura";
import { MensagemDaBase } from "./MensagemDaBase";
import { idDoNome } from "./nomes";

const LER_DE_NOVO = "Ler o arquivo de novo";
const LER = "Ler arquivo";
/** Quem veio da lista volta para ela como estava, com o filtro. */
const DA_LISTA = { daLista: true };

type CelulaBaseProps = {
    base: Base;
    /** Como ela é chamada fora da linha: com o período, se o nome se repete. */
    nomeUnico: string;
    /** Quando foi importada, se nada mais a distingue de outra. */
    importada?: string;
    /** `id` do texto do período, na espinha. */
    idDoPeriodo: string;
    leitura: Leitura;
    /** Por que o último pedido de leitura não passou. */
    recusa?: string;
    aoLer: () => void;
    aoExcluir: () => void;
};

/** Uma base na lista: o nome, quantas linhas tem e, só quando há algo a dizer, o que houve com a leitura. */
export function CelulaBase({ base, nomeUnico, importada, idDoPeriodo, leitura, recusa, aoLer, aoExcluir }: CelulaBaseProps) {
    const navegar = useNavigate();
    const nome = useRef<HTMLAnchorElement>(null);
    const idDaData = useId();
    const linhas = linhasDaBase(base);
    const detalhe = [linhas != null && quantasLinhas(linhas), base.subtype].filter(Boolean).join(", ");
    const ocupada = leitura === "lendo" || leitura === "fila";

    const botaoDeLer = (rotulo: string) => (
        <Button
            variant="outline"
            // Com o texto ampliado, a frase não cabe numa linha da coluna.
            className="mt-1.5 h-auto min-h-8 max-w-full whitespace-normal px-3 py-1 text-left"
            onClick={() => {
                nome.current?.focus(); // o botão vai sumir
                aoLer();
            }}
        >
            {rotulo}
            <span className="sr-only"> {nomeUnico}</span>
        </Button>
    );

    return (
        <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
                <Link
                    ref={nome}
                    id={idDoNome(base.id)}
                    to={`/bases/${base.id}`}
                    state={DA_LISTA}
                    aria-describedby={importada ? `${idDoPeriodo} ${idDaData}` : idDoPeriodo}
                    className={cn(ELO, "-my-1 block w-fit max-w-full py-1 leading-5 [overflow-wrap:anywhere]")}
                    {...FOCO_DA_LISTA}
                >
                    {nomeDaBase(base)}
                </Link>
                {detalhe && <p className="leading-5 text-muted-foreground [overflow-wrap:anywhere]">{detalhe}</p>}
                {importada && (
                    <p id={idDaData} className="leading-5 text-muted-foreground">
                        Importada em {importada}
                    </p>
                )}
                {leitura === "lendo" && (
                    <>
                        <div className="mb-[5px] mt-2">
                            <BarraEmCurso />
                        </div>
                        <p className="leading-5 text-muted-foreground">Lendo o arquivo</p>
                    </>
                )}
                {leitura === "fila" && <p className="leading-5 text-muted-foreground">Na fila para ler</p>}
                {leitura === "falhou" && (
                    <>
                        <MensagemDaBase grave>{falhaDaLeitura(base)}</MensagemDaBase>
                        {botaoDeLer(LER_DE_NOVO)}
                    </>
                )}
                {leitura === "releitura" && <MensagemDaBase>{falhaDaReleitura(base)}</MensagemDaBase>}
                {(leitura === "lida" || leitura === "releitura") && base.aviso && (
                    <MensagemDaBase grave={base.aviso.severidade === "erro"}>{base.aviso.mensagem}</MensagemDaBase>
                )}
                {leitura === "parada" && botaoDeLer(LER)}
                {recusa && (
                    <div role="alert">
                        <MensagemDaBase grave>{recusa}</MensagemDaBase>
                    </div>
                )}
            </div>
            {/* No meio das duas linhas de sempre, nome e detalhe. */}
            <div className="-mr-2 mt-1 shrink-0">
                <MenuAcoes
                    rotulo={`Mais ações de ${nomeUnico}`}
                    itens={[
                        { rotulo: "Abrir", icone: FileText, aoEscolher: () => navegar(`/bases/${base.id}`, { state: DA_LISTA }) },
                        { rotulo: leitura === "parada" ? LER : LER_DE_NOVO, icone: RefreshCw, desabilitado: ocupada, aoEscolher: aoLer },
                        "separador",
                        { rotulo: "Excluir base", icone: Trash2, destrutivo: true, desabilitado: ocupada, aoEscolher: aoExcluir },
                    ]}
                />
            </div>
        </div>
    );
}
