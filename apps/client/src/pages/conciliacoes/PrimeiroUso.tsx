import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { useImportar } from "./useImportar";

/** Nenhuma base e nenhuma conciliação: o T vazio, com o lugar de cada arquivo e o que vem depois. */
export function PrimeiroUso() {
    return (
        <>
            <CabecalhoPagina titulo="Comece pelas duas bases" apoio="Solte o arquivo da contabilidade de um lado e o do fiscal do outro." />
            <div className="mx-5 mb-5 grid flex-1 grid-cols-[minmax(0,1fr)_minmax(260px,.9fr)_minmax(0,1fr)] border-t-[3px] border-foreground [&>*]:px-[18px] [&>*]:py-[22px]">
                <Lado lado="CONTABIL" nome="Contábil" exemplo="Por exemplo, o razão de fornecedores." area="Solte o arquivo contábil" />
                <section className="border-x-2 border-foreground bg-card">
                    <h2 className="titulo text-[17px] leading-6">Depois disso</h2>
                    <p className="mb-3 mt-2">Você diz qual coluna é a nota e qual é o valor, e o app compara as duas bases.</p>
                    <p className="text-muted-foreground">
                        O resultado mostra o que bateu, o que ficou diferente e o que só existe de um lado. Tudo fica neste computador.
                    </p>
                </section>
                <Lado lado="FISCAL" nome="Fiscal" exemplo="Por exemplo, o livro de entradas." area="Solte o arquivo fiscal" />
            </div>
        </>
    );
}

function Lado({ lado, nome, exemplo, area }: { lado: BaseType; nome: string; exemplo: string; area: string }) {
    const importar = useImportar();
    return (
        <section>
            <h2 className="titulo text-[17px] leading-6">{nome}</h2>
            <p className="mb-3 text-muted-foreground">{exemplo}</p>
            <AreaTracejada aoClicar={() => importar(lado)} aoSoltar={(arquivos) => importar(lado, { arquivos })}>
                <span className="grid min-h-44 content-center gap-1">
                    {area}
                    <span className="text-balance text-[13px] font-normal leading-5 text-muted-foreground">
                        ou clique para escolher. XLSX, XLSB, XLS, CSV ou TXT
                    </span>
                </span>
            </AreaTracejada>
        </section>
    );
}
