import type { ReactNode } from "react";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { useImportar } from "@/hooks/useImportar";

/** Nenhuma base ainda: o T vazio, com o lugar do arquivo de cada lado. `children` vai na espinha. */
export function ContaVazia({ colunas, children }: { colunas: string; children?: ReactNode }) {
    return (
        <div
            className="mx-5 mb-5 grid flex-1 border-t-[3px] border-foreground [&>*]:px-[18px] [&>*]:py-[22px]"
            style={{ gridTemplateColumns: colunas }}
        >
            <Lado tipo="CONTABIL" nome="Contábil" exemplo="Por exemplo, o razão de fornecedores." area="Solte o arquivo contábil" />
            <div className="border-x-2 border-foreground bg-card">{children}</div>
            <Lado tipo="FISCAL" nome="Fiscal" exemplo="Por exemplo, o livro de entradas." area="Solte o arquivo fiscal" />
        </div>
    );
}

function Lado({ tipo, nome, exemplo, area }: { tipo: BaseType; nome: string; exemplo: string; area: string }) {
    const importar = useImportar();
    return (
        <section>
            <h2 className="titulo text-[17px] leading-6">{nome}</h2>
            <p className="mb-3 text-muted-foreground">{exemplo}</p>
            <AreaTracejada aoClicar={() => importar(tipo)} aoSoltar={(arquivos) => importar(tipo, { arquivos })}>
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
