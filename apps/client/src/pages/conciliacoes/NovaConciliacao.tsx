import { useSearchParams } from "react-router-dom";
import { CarregandoPagina } from "@/components/Layout";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Falha } from "@/components/razonete/Falha";
import { useSoltoFora } from "@/hooks/useSoltoFora";
import { FormularioDaNova } from "./FormularioDaNova";
import { useNova } from "./useNova";

/** O T como formulário: bases contábeis à esquerda, o que fazer na espinha e bases fiscais à direita. */
export default function NovaConciliacao() {
    const [url] = useSearchParams();
    const { estado, bases, regras, ultima, de, semDe, mensagemDaFalha, tentarDeNovo } = useNova(url.get("de"));
    useSoltoFora();
    return (
        // Cada coluna rola sozinha; se a janela for baixa demais para isso, rola a página, com o rodapé preso nela.
        <div className="flex h-full min-h-[420px] flex-col">
            <CabecalhoPagina titulo="Nova conciliação" apoio="Marque as bases de cada lado e as regras no meio." />
            {estado === "carregando" && <CarregandoPagina />}
            {estado === "falha" && (
                <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">
                    <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível carregar bases e regras</h2>
                    <Falha mensagem={mensagemDaFalha} aoTentar={tentarDeNovo} />
                </div>
            )}
            {estado === "aberta" && <FormularioDaNova bases={bases} regras={regras} ultima={ultima} de={de} semDe={semDe} />}
        </div>
    );
}
