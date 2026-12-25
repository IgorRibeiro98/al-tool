import { CarregandoPagina } from "@/components/Layout";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { Falha } from "@/components/razonete/Falha";
import { useSoltoFora } from "@/hooks/useSoltoFora";
import { FormularioDaCopia } from "./FormularioDaCopia";
import { useNovaAtribuicao } from "./useNovaAtribuicao";

/** O T como formulário: a contábil à esquerda, a fiscal à direita e, na espinha, o sentido da cópia e como ela casa. */
export default function NovaAtribuicao() {
    const { estado, bases, pares, mensagemDaFalha, tentarDeNovo } = useNovaAtribuicao();
    useSoltoFora();
    return (
        // Cada coluna rola sozinha; se a janela for baixa demais para isso, rola a página, com o rodapé preso nela.
        <div className="flex h-full min-h-[420px] flex-col">
            <CabecalhoPagina titulo="Nova atribuição" apoio="Escolha o sentido da cópia e as colunas que vão junto." />
            {estado === "carregando" && <CarregandoPagina />}
            {estado === "falha" && (
                <div className="mx-5 border-t-[3px] border-foreground pt-4 text-sm">
                    <h2 className="titulo mb-1 text-[17px] leading-6">Não foi possível carregar bases e chaves</h2>
                    <Falha mensagem={mensagemDaFalha} aoTentar={tentarDeNovo} />
                </div>
            )}
            {estado === "aberta" && <FormularioDaCopia bases={bases} pares={pares} />}
        </div>
    );
}
