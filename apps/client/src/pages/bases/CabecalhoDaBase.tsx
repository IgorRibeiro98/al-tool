import { FileText, ListChecks, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ListaDeAvisos } from "@/components/ListaDeAvisos";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { MenuAcoes } from "@/components/razonete/MenuAcoes";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { ladoDaBase, linhasDaBase, nomeDaBase, periodoDaBase, quantasLinhas } from "@/lib/bases";
import { NOMES_DOS_LADOS } from "../resultado/filtros";
import { DialogoRenomear } from "./DialogoRenomear";
import { EstadoDosDados } from "./EstadoDosDados";
import { ExcluirBase } from "./ExcluirBase";
import { LER, LER_DE_NOVO, type Leitura } from "./leitura";
import { PainelArquivo } from "./PainelArquivo";
import { PainelFormato } from "./PainelFormato";
import { RelerBase } from "./RelerBase";

type CabecalhoDaBaseProps = {
    base: Base;
    colunas: BaseColumn[] | undefined;
    leitura: Leitura;
    aoLer: (pedido?: { reler: true }) => void;
    /** Ela acaba de ser excluída: esta tela não pode mais perguntar por ela. */
    aoExcluir: () => void;
};

type Aberto = "renomear" | "arquivo" | "formato" | "reler" | "excluir" | "avisos";

/** O nome da base, o estado dos dados e o que se faz com ela inteira. O que é de uma coluna fica na coluna. */
export function CabecalhoDaBase({ base, colunas, leitura, aoLer, aoExcluir }: CabecalhoDaBaseProps) {
    const [aberto, setAberto] = useState<Aberto | null>(null);
    const painel = (qual: Aberto) => ({ aberto: aberto === qual, aoFechar: () => setAberto(null) });
    const navegar = useNavigate();
    // Quem veio da lista volta para ela como estava, com o filtro.
    const daLista = !!(useLocation().state as { daLista?: boolean } | null)?.daLista;

    const nome = nomeDaBase(base);
    const lado = ladoDaBase(base);
    const temPlanilha = leitura === "lida" || leitura === "releitura";
    const ocupada = leitura === "fila" || leitura === "lendo";
    const linhas = temPlanilha ? linhasDaBase(base) : null;
    return (
        <>
            <CabecalhoPagina
                titulo={nome}
                apoio={
                    <>
                        {[NOMES_DOS_LADOS[lado], periodoDaBase(base), linhas != null && quantasLinhas(linhas)].filter(Boolean).join(", ")}.{" "}
                        {temPlanilha && <EstadoDosDados baseId={base.id} aoAbrir={() => setAberto("avisos")} />}
                    </>
                }
            >
                <Button variant="ghost" className="h-8 px-3" onClick={() => (daLista ? navegar(-1) : navegar("/bases"))}>
                    Voltar
                </Button>
                {temPlanilha && (
                    <Button asChild variant="outline" className="h-8 px-3">
                        <Link to={`/conciliacoes/new?${lado}=${base.id}`}>Conciliar esta base</Link>
                    </Button>
                )}
                <MenuAcoes
                    rotulo="Mais ações"
                    itens={[
                        { rotulo: "Renomear ou trocar período", icone: Pencil, aoEscolher: () => setAberto("renomear") },
                        { rotulo: "Detalhes do arquivo", icone: FileText, aoEscolher: () => setAberto("arquivo") },
                        { rotulo: "Usar formato de outra base", icone: ListChecks, desabilitado: !temPlanilha, aoEscolher: () => setAberto("formato") },
                        {
                            rotulo: leitura === "parada" ? LER : LER_DE_NOVO,
                            icone: RefreshCw,
                            desabilitado: ocupada,
                            aoEscolher: () => (base.tabela_sqlite ? setAberto("reler") : aoLer()),
                        },
                        "separador",
                        { rotulo: "Excluir base", icone: Trash2, destrutivo: true, desabilitado: ocupada, aoEscolher: () => setAberto("excluir") },
                    ]}
                />
            </CabecalhoPagina>

            <PainelLateral titulo="Avisos" {...painel("avisos")}>
                <ListaDeAvisos escopo="base" id={base.id} visual="painel" />
            </PainelLateral>
            <DialogoRenomear base={base} {...painel("renomear")} />
            <PainelArquivo base={base} colunas={colunas} {...painel("arquivo")} />
            <PainelFormato base={base} {...painel("formato")} />
            <RelerBase id={base.id} nome={nome} {...painel("reler")} aoLer={() => aoLer({ reler: true })} />
            <ExcluirBase
                id={base.id}
                nome={nome}
                {...painel("excluir")}
                aoExcluir={() => {
                    aoExcluir();
                    if (daLista) navegar(-1);
                    else navegar("/bases", { replace: true });
                }}
            />
        </>
    );
}
