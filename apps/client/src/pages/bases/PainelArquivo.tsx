import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ListaDeAvisos } from "@/components/ListaDeAvisos";
import { ELO } from "@/components/razonete/estilo";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { useBasesQuery } from "@/hooks/useBases";
import { lendo, linhasDaBase, rotuloDaBase } from "@/lib/bases";
import { dataEHora, inteiro } from "@/lib/formato";
import { cn } from "@/lib/utils";

const SO_CODIGO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.\w+)?$/i;

/** O nome com que o arquivo foi importado, sem a pasta e o código que o app põe na frente. */
function nomeDoArquivo(caminho: string | null | undefined) {
    const nome = (caminho ?? "").split(/[\\/]/).at(-1)!.replace(/^[0-9a-f]{32}_/, "");
    // A primeira versão do app guardava só o código.
    return nome && !SO_CODIGO.test(nome) ? nome : "O nome não ficou guardado";
}

/** 1 → "A", 28 → "AB", como no Excel. */
function letraDaColuna(n: number): string {
    return n < 1 ? "" : letraDaColuna(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26));
}

type PainelArquivoProps = { base: Base; colunas: BaseColumn[] | undefined; aberto: boolean; aoFechar: () => void };

/** De onde a base veio, e o que a leitura achou nela. */
export function PainelArquivo({ base, colunas, aberto, aoFechar }: PainelArquivoProps) {
    return (
        <PainelLateral titulo="Detalhes do arquivo" aberto={aberto} aoFechar={aoFechar}>
            <Detalhes base={base} colunas={colunas} />
        </PainelLateral>
    );
}

function Detalhes({ base, colunas }: Pick<PainelArquivoProps, "base" | "colunas">) {
    const lida = !!base.tabela_sqlite && !lendo(base);
    const { data: bases } = useBasesQuery();
    const linhas = lida ? linhasDaBase(base) : null;
    const doApp = colunas?.filter((c) => c.derivada).length ?? 0;
    const referencia = bases?.find((b) => b.id === base.reference_base_id);

    const fatos: Array<[string, ReactNode]> = [
        ["Arquivo", nomeDoArquivo(base.arquivo_caminho)],
        ["Importado", dataEHora(base.created_at)],
        ["Subtipo", base.subtype],
        ["Linha do cabeçalho", base.header_linha_inicial && inteiro(base.header_linha_inicial)],
        ["Primeira coluna", base.header_coluna_inicial && letraDaColuna(base.header_coluna_inicial)],
        ["Linhas", linhas != null && inteiro(linhas)],
        ["Colunas", lida && colunas && inteiro(colunas.length) + (doApp > 0 ? `, sendo ${doApp} ${doApp === 1 ? "criada" : "criadas"} pelo app` : "")],
        [
            "Base de referência",
            base.reference_base_id &&
                bases &&
                (referencia ? (
                    <Link to={`/bases/${referencia.id}`} className={cn(ELO, "-my-1 inline-block py-1")}>
                        {rotuloDaBase(referencia)}
                    </Link>
                ) : (
                    "não existe mais"
                )),
        ],
    ];
    return (
        <>
            {lida && (
                <div className="min-h-9 border-b pb-3.5">
                    <ListaDeAvisos escopo="base" id={base.id} visual="painel" />
                </div>
            )}
            <dl>
                {fatos
                    .filter(([, dito]) => dito)
                    .map(([nome, dito]) => (
                        <div key={nome} className="border-b py-2.5 leading-5 last:border-0 [overflow-wrap:anywhere]">
                            <dt className="text-[13px] text-muted-foreground">{nome}</dt>
                            <dd>{dito}</dd>
                        </div>
                    ))}
            </dl>
        </>
    );
}
