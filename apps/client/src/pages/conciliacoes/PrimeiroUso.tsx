import { ContaVazia } from "@/components/ContaVazia";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";

/** Nenhuma base e nenhuma conciliação: o T vazio, com o lugar de cada arquivo e o que vem depois. */
export function PrimeiroUso() {
    return (
        <>
            <CabecalhoPagina titulo="Comece pelas duas bases" apoio="Solte o arquivo da contabilidade de um lado e o do fiscal do outro." />
            <ContaVazia colunas="minmax(0,1fr) minmax(260px,.9fr) minmax(0,1fr)">
                <h2 className="titulo text-[17px] leading-6">Depois disso</h2>
                <p className="mb-3 mt-2">Você diz qual coluna é a nota e qual é o valor, e o app compara as duas bases.</p>
                <p className="text-muted-foreground">
                    O resultado mostra o que bateu, o que ficou diferente e o que só existe de um lado. Tudo fica neste computador.
                </p>
            </ContaVazia>
        </>
    );
}
