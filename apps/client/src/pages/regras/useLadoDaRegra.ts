import { useState } from "react";
import { useBaseColumnsQuery, useBasesQuery } from "@/hooks/useBases";
import { explicarFalha } from "@/hooks/useNotas";
import { basesParaEscolher, falhaDaLeitura, ladoDaBase, lendo, rotuloDaBase, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { letraDaColuna } from "@/lib/colunaDaPlanilha";
import type { Campos, NomeDoCampo, Problema } from "./useFormulario";

/** Como o lado aparece no nome dos campos e nas frases. */
export const NOME_DO_LADO = { a: "contábil", b: "fiscal" } as const satisfies Record<Lado, string>;

type Opcao = { valor: string; texto: string };

const tituloDa = (c: BaseColumn) => c.excel_name?.trim() || c.sqlite_name;

/** As de mesmo título dizem em que coluna da planilha cada uma está. */
function opcoesDeColuna(colunas: BaseColumn[]): Opcao[] {
    const vezes = new Map<string, number>();
    for (const c of colunas) vezes.set(tituloDa(c), (vezes.get(tituloDa(c)) ?? 0) + 1);
    return colunas.map((c) => {
        const titulo = tituloDa(c);
        return { valor: c.sqlite_name, texto: vezes.get(titulo)! > 1 ? `${titulo}, coluna ${letraDaColuna(c.col_index)}` : titulo };
    });
}

/** O que há de errado com a base gravada na regra. A regra não depende dela para rodar: só para escolher colunas. */
function oQueHaComABase(base: Base | undefined, lado: Lado, quem: string): string | null {
    if (!base) return "A base desta regra foi excluída. A regra continua valendo. Para trocar as colunas, escolha outra base.";
    if (ladoDaBase(base) !== lado) return `Esta base é ${NOME_DO_LADO[ladoDaBase(base)]}, e ${quem} só olha a ${NOME_DO_LADO[lado]}. Escolha outra.`;
    if (base.tabela_sqlite) return null;
    if (lendo(base)) return "O arquivo desta base está sendo lido. As colunas aparecem quando a leitura terminar.";
    if (base.ingest_status === "FAILED") return `${falhaDaLeitura(base)}. Leia de novo em Bases ou escolha outra.`;
    return "O arquivo desta base ainda não foi lido. Leia em Bases ou escolha outra.";
}

/** No lugar de um nome que ainda não se sabe. */
const semResposta = (chegando: boolean) => (chegando ? "Carregando" : "Não carregou");

/** Um lado da regra: as bases que servem de fonte e as colunas da escolhida. */
export function useLadoDaRegra(lado: Lado, baseId: number | null) {
    const bases = useBasesQuery();
    const daBase = useBaseColumnsQuery(baseId);
    const base = bases.data?.find((b) => b.id === baseId);
    // A de uma base não lida vem vazia, e não quer dizer que a regra pede coluna que não existe.
    const colunas = base?.tabela_sqlite ? daBase.data : undefined;
    const opcoes = opcoesDeColuna(colunas ?? []);

    // Quando a base muda, a coluna que ela não tem continua com o título que tinha na outra.
    const [vistas, setVistas] = useState<{ de?: BaseColumn[]; titulos: Record<string, string> }>({ titulos: {} });
    if (daBase.data && daBase.data !== vistas.de) {
        const titulos = Object.fromEntries(daBase.data.map((c) => [c.sqlite_name, tituloDa(c)]));
        setVistas({ de: daBase.data, titulos: { ...vistas.titulos, ...titulos } });
    }
    const tituloDe = (coluna: string) => vistas.titulos[coluna] ?? coluna;

    const colunasChegando = baseId != null && daBase.isPending;

    /** `quem`: "o estorno". */
    function problemas<C extends Campos>(campos: C, quem: string, campoBase: NomeDoCampo<C>, camposDeColuna: NomeDoCampo<C>[]): Problema<C>[] {
        // Sem ela não há coluna para escolher, e os campos delas já dizem isso.
        if (baseId == null) return [{ campo: campoBase, texto: "Escolha a base." }];
        const daBaseGravada = bases.data && oQueHaComABase(base, lado, quem);
        if (daBaseGravada) return [{ campo: campoBase, texto: daBaseGravada, jaDito: true }];
        if (!colunas) return [{ campo: campoBase, texto: "Sem as colunas desta base, não dá para conferir a regra." }];
        return camposDeColuna.flatMap((campo): Problema<C>[] => {
            const coluna = campos[campo];
            if (!coluna) return [{ campo, texto: "Escolha a coluna." }];
            if (colunas.some((c) => c.sqlite_name === coluna)) return [];
            return [{ campo, texto: `Esta base não tem a coluna ${tituloDe(String(coluna))}. Escolha outra.`, jaDito: true, por: [campoBase] }];
        });
    }

    return {
        lado,
        baseId,
        /** Nulo enquanto as bases não chegam. */
        opcoesDeBase: bases.data
            ? basesParaEscolher(bases.data.filter((b) => b.tipo === TIPO_DO_LADO[lado] && b.tabela_sqlite)).map(({ id, nome, detalhe }) => ({
                  valor: String(id),
                  texto: `${nome}, ${detalhe}`,
              }))
            : null,
        /** Para a base que não está entre as opções. */
        nomeDaBase: !bases.data ? semResposta(bases.isPending) : base ? rotuloDaBase(base) : "Base excluída",
        basesChegando: bases.isPending,
        opcoesDeColuna: opcoes,
        colunasChegando,
        /** Para a coluna que não está entre as opções. O nome interno só aparece se ela não tem mesmo um título. */
        nomeDaColuna: (coluna: string) => vistas.titulos[coluna] ?? (daBase.data ? coluna : semResposta(colunasChegando)),
        problemas,
        falha:
            bases.isError && !bases.data
                ? { mensagem: explicarFalha("Não foi possível carregar as bases", bases.error), aoTentar: () => void bases.refetch() }
                : daBase.isError && !daBase.data
                  ? { mensagem: explicarFalha("Não foi possível carregar as colunas", daBase.error), aoTentar: () => void daBase.refetch() }
                  : undefined,
    };
}

export type LadoDaRegra = ReturnType<typeof useLadoDaRegra>;
