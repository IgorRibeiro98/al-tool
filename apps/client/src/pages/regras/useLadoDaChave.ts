import { useState } from "react";
import { useBasesQuery, useColunasDasBases } from "@/hooks/useBases";
import { maisNovaPrimeiro, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { asQueFaltam, useLadoDaRegra } from "./useLadoDaRegra";

type DaChave = {
    /** "": todos. */
    subtipo: string;
    colunas: string[];
    /** As colunas e o subtipo gravados: quando mudam, a base que servia para os de antes pode não servir. O resto da chave não conta. */
    gravados: { subtipo: string; colunas: string[] };
};

/**
 * Um lado da chave. A chave não guarda de que base vieram as colunas, e o app não precisa saber: qualquer base que as
 * tenha serve. A base aqui é só para escolher e dar nome a elas. Enquanto a pessoa não escolhe uma, é a mais nova do
 * lado e do subtipo que tem todas as colunas da chave; se nenhuma tem, a mais nova.
 */
export function useLadoDaChave(lado: Lado, { subtipo, colunas, gravados }: DaChave) {
    const versao = JSON.stringify(gravados);
    const bases = useBasesQuery();
    const doLado = (bases.data ?? []).filter((b) => b.tipo === TIPO_DO_LADO[lado] && b.tabela_sqlite).sort(maisNovaPrimeiro);
    const doSubtipo = subtipo ? doLado.filter((b) => b.subtype === subtipo) : doLado;
    const servem = (doSubtipo.length > 0 ? doSubtipo : doLado).map((b) => b.id);

    // As de quando se começou a procurar: marcar uma coluna não pode trocar a base que a pessoa está vendo.
    const [procurada, setProcurada] = useState({ subtipo, colunas, versao });
    if (procurada.subtipo !== subtipo || procurada.versao !== versao) setProcurada({ subtipo, colunas, versao });

    const [escolhida, escolherBase] = useState<number | null>(null);
    const daPessoa = escolhida != null && servem.includes(escolhida) ? escolhida : null;

    // As colunas de cada base são um pedido: quase sempre a primeira serve, e as outras nem são lidas.
    const [quantas, setQuantas] = useState(1);
    const olhadas = daPessoa == null ? servem.slice(0, quantas) : [];
    const consultas = useColunasDasBases(olhadas);
    const lugar = consultas.findIndex((q) => q.isPending || (q.data && asQueFaltam(q.data, procurada.colunas).length === 0));
    const achada = lugar >= 0 && !consultas[lugar].isPending ? olhadas[lugar] : null;
    const procurando = daPessoa == null && achada == null && (lugar >= 0 || olhadas.length < servem.length);
    if (procurando && lugar < 0) setQuantas(quantas * 2);

    const baseId = daPessoa ?? achada ?? (procurando ? null : (servem[0] ?? null));
    const daRegra = useLadoDaRegra(lado, baseId, (b) => servem.includes(b.id));
    const chegando = daRegra.basesChegando || procurando;
    // Sem nenhuma base para dar o título, o nome gravado é a única coisa que há para mostrar.
    const semBase = baseId == null && !chegando && !!bases.data;
    const tituloDaColuna = (coluna: string) => daRegra.tituloDaColuna(coluna) ?? (semBase ? coluna : null);
    return {
        ...daRegra,
        basesChegando: chegando,
        tituloDaColuna,
        nomeDaColuna: (coluna: string) => tituloDaColuna(coluna) ?? (baseId == null ? (chegando ? "Carregando" : "Não carregou") : daRegra.nomeDaColuna(coluna)),
        escolherBase,
        nenhumaBase: !!bases.data && doLado.length === 0,
        /** As que se oferecem são de outro subtipo. */
        semBaseDoSubtipo: doLado.length > 0 && doSubtipo.length === 0,
    };
}

export type LadoDaChave = ReturnType<typeof useLadoDaChave>;
