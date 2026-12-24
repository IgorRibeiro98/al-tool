import { Plus } from "lucide-react";
import { useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ContaVazia } from "@/components/ContaVazia";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { CampoDeFiltro } from "@/components/razonete/CampoDeFiltro";
import { ELO } from "@/components/razonete/estilo";
import { Falha } from "@/components/razonete/Falha";
import { Button } from "@/components/ui/button";
import { useBasesQuery } from "@/hooks/useBases";
import { FOCO_DA_LISTA } from "@/hooks/useDevolverFoco";
import { useFocoDeQuemSai } from "@/hooks/useFocoDeQuemSai";
import { mensagemDoErro } from "@/hooks/useNotas";
import { useSoltoFora } from "@/hooks/useSoltoFora";
import { cn } from "@/lib/utils";
import { COLUNAS } from "./colunas";
import { idDoNome } from "./nomes";
import { TabelaBases } from "./TabelaBases";

/** As bases importadas, por período: contábeis de um lado, fiscais do outro. */
export default function Bases() {
    const { data, error, isError, isFetchedAfterMount, refetch } = useBasesQuery({ refetchOnMount: "always" });
    const [url, setUrl] = useSearchParams();
    const campo = useRef<HTMLInputElement>(null);
    const guardarLugar = useFocoDeQuemSai(data);
    useSoltoFora();

    // Ao voltar de Importar, o que está guardado pode ser o vazio de antes.
    const bases = data?.length === 0 && (!isFetchedAfterMount || isError) ? undefined : data;
    const falhou = !bases && isError;
    const vazia = bases?.length === 0;

    const filtro = url.get("nome") ?? "";
    const filtrar = (texto: string) => {
        const nova = new URLSearchParams(url);
        if (texto) nova.set("nome", texto);
        else nova.delete("nome");
        setUrl(nova, { replace: true });
    };

    return (
        <div className="flex min-h-full flex-col">
            <CabecalhoPagina
                titulo="Bases"
                apoio={vazia ? "Solte o arquivo da contabilidade de um lado e o do fiscal do outro." : "Cada linha é um período."}
            >
                {!vazia && !falhou && (
                    <CampoDeFiltro refCampo={campo} rotulo="Filtrar por nome" valor={filtro} aoMudar={filtrar} className="w-[210px]" />
                )}
                <Button asChild className="h-8 px-3">
                    <Link to="/bases/new" {...FOCO_DA_LISTA}>
                        <Plus />
                        Importar base
                    </Link>
                </Button>
            </CabecalhoPagina>
            {falhou ? (
                <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">
                    <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível abrir a lista</h2>
                    <Falha mensagem={mensagemDoErro(error)} aoTentar={() => void refetch()} />
                </div>
            ) : vazia ? (
                <ContaVazia colunas={COLUNAS} />
            ) : (
                <div className="px-5 pb-6 pt-1.5 text-sm">
                    {isError && (
                        <div role="alert" className="mb-3 flex items-center gap-3">
                            <p>Não foi possível atualizar a lista.</p>
                            <button type="button" onClick={() => void refetch()} className={cn(ELO, "min-h-7")}>
                                Tentar de novo
                            </button>
                        </div>
                    )}
                    <TabelaBases
                        bases={bases}
                        filtro={filtro}
                        aoLimpar={() => {
                            filtrar("");
                            campo.current?.focus();
                        }}
                        aoSumir={(id) => guardarLugar(idDoNome(id))}
                    />
                </div>
            )}
        </div>
    );
}
