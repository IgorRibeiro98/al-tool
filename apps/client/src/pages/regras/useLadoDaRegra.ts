import { useState } from "react";
import { useBasesQuery, useColunasDasBases } from "@/hooks/useBases";
import { explicarFalha } from "@/hooks/useNotas";
import { basesParaEscolher, falhaDaLeitura, ladoDaBase, lendo, NOME_DO_LADO, rotuloDaBase, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { deste, oArtigo, type Tipo } from "./tipos";
import type { Campos, NomeDoCampo, Onde, Problema } from "./useFormulario";

type Opcao = { valor: string; texto: string };

/** A sem título é dita pela letra, como no backend (`titulos.sem_titulo`): o nome interno não está na planilha. */
export const tituloDa = (c: BaseColumn) => c.excel_name?.trim() || (c.letra ? `Sem título, coluna ${c.letra}` : c.sqlite_name);

/** As de mesmo título dizem em que coluna da planilha cada uma está. */
export function opcoesDeColuna(colunas: BaseColumn[]): Opcao[] {
    const vezes = new Map<string, number>();
    for (const c of colunas) vezes.set(tituloDa(c), (vezes.get(tituloDa(c)) ?? 0) + 1);
    return colunas.map((c) => {
        const titulo = tituloDa(c);
        const qual = c.letra ? `coluna ${c.letra}` : "criada pelo app";
        return { valor: c.sqlite_name, texto: vezes.get(titulo)! > 1 ? `${titulo}, ${qual}` : titulo };
    });
}

/** O que há de errado com a base gravada na regra. A regra não depende dela para rodar: só para escolher colunas. */
function oQueHaComABase(base: Base | undefined, lado: Lado, tipo: Tipo): string | null {
    if (!base) return `A base ${deste(tipo)} foi excluída. ${oArtigo(tipo)} ${tipo.nome} continua valendo. Para trocar as colunas, escolha outra base.`;
    if (ladoDaBase(base) !== lado) {
        const quer = tipo.soUmLado ? `${tipo.soUmLado} só olha a` : "deste lado entra uma";
        return `Esta base é ${NOME_DO_LADO[ladoDaBase(base)]}, e ${quer} ${NOME_DO_LADO[lado]}. Escolha outra.`;
    }
    if (base.tabela_sqlite) return null;
    if (lendo(base)) return "O arquivo desta base está sendo lido. As colunas aparecem quando a leitura terminar.";
    if (base.ingest_status === "FAILED") return `${falhaDaLeitura(base)}. Leia de novo em Bases ou escolha outra.`;
    return "O arquivo desta base ainda não foi lido. Leia em Bases ou escolha outra.";
}

/** O app cria estas a partir de outra coluna, e só na hora de conciliar: a base ainda pode não ter. */
const DERIVADA = /^(?:abs_|inverter_a_|inverter_)/;

const tem = (colunas: BaseColumn[], coluna: string) => colunas.some((c) => c.sqlite_name === coluna);
/** Das colunas de uma chave, as que a base não tem e o app não vai criar. */
export const asQueFaltam = (colunas: BaseColumn[], daChave: string[]) =>
    daChave.filter((c) => !tem(colunas, c) && !(DERIVADA.test(c) && tem(colunas, c.replace(DERIVADA, ""))));

/** "ABS de Valor": o nome da que não está na lista da base, a partir do título da coluna de onde ela sai. */
export const tituloDaDerivada = (coluna: string, titulos: Map<string, string>) => {
    const origem = DERIVADA.test(coluna) && titulos.get(coluna.replace(DERIVADA, ""));
    return origem ? `${coluna.startsWith("abs_") ? "ABS" : "Inverter"} de ${origem}` : undefined;
};

/** Um lado da regra: as bases que servem de fonte e as colunas da escolhida. `serve`: quais das lidas daquele lado se oferecem. */
export function useLadoDaRegra(lado: Lado, baseId: number | null, serve: (base: Base) => boolean = () => true) {
    const bases = useBasesQuery();
    // Todas as que a pessoa já teve aqui: a coluna que a de agora não tem continua com o título que tinha na outra.
    const [vistas, setVistas] = useState<number[]>(baseId == null ? [] : [baseId]);
    if (baseId != null && vistas.at(-1) !== baseId) setVistas([...vistas.filter((id) => id !== baseId), baseId]);
    const dasVistas = useColunasDasBases(vistas);
    const daBase = baseId == null ? undefined : dasVistas[vistas.indexOf(baseId)];

    const base = bases.data?.find((b) => b.id === baseId);
    // A de uma base não lida vem vazia, e não quer dizer que a regra pede coluna que não existe.
    const colunas = base?.tabela_sqlite ? daBase?.data : undefined;
    const opcoes = opcoesDeColuna(colunas ?? []);

    // Na mesma coluna de duas bases, vale o título da mais recente.
    const titulos = new Map(dasVistas.flatMap(({ data = [] }) => data.map((c) => [c.sqlite_name, tituloDa(c)] as const)));
    const chegando = dasVistas.some((q) => q.isPending);
    const semResposta = vistas.length === 0 ? "Escolha a base antes" : chegando ? "Carregando" : dasVistas.some((q) => !q.data) ? "Não carregou" : null;
    /** Nulo antes de haver base, ou enquanto uma que ainda não respondeu pode ter o título. Só a coluna que não tem mesmo um sai com o nome interno. */
    const tituloDaColuna = (coluna: string) => titulos.get(coluna) ?? (semResposta ? null : (tituloDaDerivada(coluna, titulos) ?? coluna));

    /** A coluna escolhida não está na base. Sem as colunas dela, não dá para saber. */
    const naoTem = (coluna: string) => !!colunas && !!coluna && !tem(colunas, coluna);

    /** O que há de errado com uma coluna escolhida. Sem as colunas da base, nada: ela já diz o que há. */
    function problemasDaColuna<C>(coluna: string, campo: Onde<C>, campoBase: NomeDoCampo<C>, saida = "Escolha outra."): Problema<C>[] {
        if (!colunas) return [];
        if (!coluna) return [{ campo, texto: "Escolha a coluna." }];
        if (!naoTem(coluna)) return [];
        const titulo = tituloDaColuna(coluna);
        return [{ campo, texto: `Esta base não tem a coluna ${titulo ?? "que a regra usa"}. ${saida}`, jaDito: true, por: [campoBase] }];
    }

    function problemas<C extends Campos>(campos: C, tipo: Tipo, campoBase: NomeDoCampo<C>, camposDeColuna: NomeDoCampo<C>[]): Problema<C>[] {
        // Sem ela não há coluna para escolher, e os campos delas já dizem isso.
        if (baseId == null) return [{ campo: campoBase, texto: "Escolha a base." }];
        const daBaseGravada = bases.data && oQueHaComABase(base, lado, tipo);
        if (daBaseGravada) return [{ campo: campoBase, texto: daBaseGravada, jaDito: true }];
        if (!colunas) return [{ campo: campoBase, texto: `Sem as colunas desta base, não dá para conferir ${oArtigo(tipo).toLowerCase()} ${tipo.nome}.` }];
        return camposDeColuna.flatMap((campo) => problemasDaColuna<C>(String(campos[campo] ?? ""), campo, campoBase));
    }

    return {
        lado,
        baseId,
        /** Nulo enquanto as bases não chegam. */
        opcoesDeBase: bases.data
            ? basesParaEscolher(bases.data.filter((b) => b.tipo === TIPO_DO_LADO[lado] && b.tabela_sqlite && serve(b))).map(({ id, nome, detalhe }) => ({
                  valor: String(id),
                  texto: `${nome}, ${detalhe}`,
              }))
            : null,
        /** Para a base que não está entre as opções. */
        nomeDaBase: !bases.data ? (bases.isPending ? "Carregando" : "Não carregou") : base ? rotuloDaBase(base) : "Base excluída",
        basesChegando: bases.isPending,
        /** As da base escolhida, se ela foi lida e já responderam. */
        colunas,
        opcoesDeColuna: opcoes,
        colunasChegando: !!daBase?.isPending,
        tituloDaColuna,
        /** Para a coluna que não está entre as opções. */
        nomeDaColuna: (coluna: string) => tituloDaColuna(coluna) ?? semResposta!,
        problemas,
        problemasDaColuna,
        naoTem,
        faltam: (daChave: string[]) => (colunas ? asQueFaltam(colunas, daChave) : []),
        falha:
            bases.isError && !bases.data
                ? { mensagem: explicarFalha("Não foi possível carregar as bases", bases.error), aoTentar: () => void bases.refetch() }
                : daBase?.isError && !daBase.data
                  ? { mensagem: explicarFalha("Não foi possível carregar as colunas", daBase.error), aoTentar: () => void daBase.refetch() }
                  : undefined,
    };
}

export type LadoDaRegra = ReturnType<typeof useLadoDaRegra>;
