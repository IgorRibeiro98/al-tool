import { useQuery } from "@tanstack/react-query";
import { Campo } from "@/components/razonete/Campo";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { useBasesQuery } from "@/hooks/useBases";
import { retry } from "@/hooks/useNotas";
import { TIPO_DO_LADO } from "@/lib/bases";
import { letraDaColuna } from "@/lib/colunaDaPlanilha";
import { fetchBaseSubtypes } from "@/services/baseService";
import { basesDeFormato, serveDeFormato } from "./formato";
import type { Escrito, ParaImportar, Problemas } from "./paraImportar";

type MaisOpcoesProps = { item: ParaImportar; problemas: Problemas; aoEscrever: (campos: Escrito) => void };

/** O que quase nunca muda: o subtipo e onde a tabela começa na planilha, dito aqui ou copiado de outra base. */
export function MaisOpcoes({ item, problemas, aoEscrever }: MaisOpcoesProps) {
    const subtipos = useQuery<Array<{ name: string }>>({
        queryKey: ["baseSubtypes"], // a mesma da tela de subtipos
        queryFn: async () => (await fetchBaseSubtypes()).data?.data ?? [],
        retry,
    });
    const bases = useBasesQuery();
    const quem = { tipo: TIPO_DO_LADO[item.lado], subtype: item.subtipo };
    const servem = basesDeFormato(bases.data ?? [], quem);
    const referencia = bases.data?.find((b) => b.id === item.referencia);

    const escolherSubtipo = (subtipo: string) => {
        const aindaServe = !referencia || serveDeFormato(referencia, { ...quem, subtype: subtipo });
        aoEscrever({ subtipo, ...(!aindaServe && { referencia: undefined }) });
    };
    const escolherReferencia = (id: string) => {
        const nova = bases.data?.find((b) => String(b.id) === id);
        aoEscrever({
            referencia: nova?.id,
            ...(nova?.header_linha_inicial && { linha: String(nova.header_linha_inicial) }),
            ...(nova?.header_coluna_inicial && { coluna: letraDaColuna(nova.header_coluna_inicial) }),
        });
    };

    const lado = "min-w-0 flex-1 basis-36";
    return (
        <>
            <div className="flex flex-wrap gap-x-2.5">
                <CampoDeEscolha
                    rotulo="Subtipo"
                    className={lado}
                    valor={item.subtipo}
                    nenhum="Nenhum"
                    opcoes={(subtipos.data ?? []).map(({ name }) => ({ valor: name, texto: name }))}
                    sumiu={item.subtipo}
                    aoEscolher={escolherSubtipo}
                    falha={
                        subtipos.isError && !subtipos.data
                            ? { mensagem: "Não foi possível carregar os subtipos.", aoTentar: () => void subtipos.refetch() }
                            : undefined
                    }
                />
                <CampoDeEscolha
                    rotulo="Copiar formato de"
                    className={lado}
                    valor={item.referencia ? String(item.referencia) : ""}
                    nenhum="Nenhuma base"
                    opcoes={servem.map(({ id, nome, detalhe }) => ({ valor: String(id), texto: `${nome}, ${detalhe}` }))}
                    sumiu="Não existe mais"
                    aoEscolher={escolherReferencia}
                    // As duas primeiras vão nos campos abaixo; o resto, a leitura copia (`BasesService._ler`).
                    recado={
                        referencia && !referencia.coluna_valor
                            ? "Copia a linha do cabeçalho, a coluna inicial e quais colunas são dinheiro, pelo nome delas. A coluna sem título só entra se as duas planilhas têm exatamente os mesmos títulos. Essa base não tem coluna de valor."
                            : "Copia a linha do cabeçalho, a coluna inicial, a coluna de valor e quais colunas são dinheiro, pelo nome delas. A coluna sem título só entra se as duas planilhas têm exatamente os mesmos títulos."
                    }
                    erro={problemas.referencia}
                    falha={
                        bases.isError && !bases.data
                            ? { mensagem: "Não foi possível carregar as bases.", aoTentar: () => void bases.refetch() }
                            : undefined
                    }
                />
            </div>
            <div className="flex flex-wrap gap-x-2.5">
                <Campo
                    rotulo="Linha do cabeçalho"
                    className={lado}
                    valor={item.linha}
                    aoMudar={(linha) => aoEscrever({ linha })}
                    aoSair={() => !item.linha.trim() && aoEscrever({ linha: "1" })}
                    erro={problemas.linha}
                />
                <Campo
                    rotulo="Coluna inicial"
                    className={lado}
                    valor={item.coluna}
                    aoMudar={(coluna) => aoEscrever({ coluna })}
                    aoSair={() => !item.coluna.trim() && aoEscrever({ coluna: "A" })}
                    erro={problemas.coluna}
                />
            </div>
        </>
    );
}
