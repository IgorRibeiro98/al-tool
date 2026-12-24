import { LADOS, type Lado } from "@/lib/bases";
import { aceito, extensao } from "@/lib/arquivosAceitos";
import { periodoDoNome } from "@/lib/periodo";
import { problemaNasOpcoes, problemasDe, type Escrito, type ParaImportar } from "./paraImportar";

/** `repetido`: já está nesse lado. `repetidoLa`: já está no lado para onde ia. */
export type Motivo = "pdf" | "formato" | "repetido" | "repetidoLa";
export type NaoEntrou = { nome: string; motivo: Motivo };
/** `vez` conta os avisos do lado: o mesmo aviso de novo também é uma novidade, e quem ouve a tela precisa saber. */
export type Fora = { vez: number; arquivos: NaoEntrou[] };

export type Importacao = {
    itens: ParaImportar[];
    /** Os que não entraram em cada lado, na última vez. */
    fora: Record<Lado, Fora>;
    /** Por que o envio não passou, quando não é culpa de um arquivo só. */
    recusa: string | null;
    proximo: number;
};

export const VAZIA: Importacao = { itens: [], fora: { a: { vez: 0, arquivos: [] }, b: { vez: 0, arquivos: [] } }, recusa: null, proximo: 1 };

/** O período que o endereço pede para cada lado; "" se não pede. */
export type PeriodoPedido = Record<Lado, string>;

export type Acao =
    /** `ilegiveis`: dos que já estão na tela, os que não se deixam mais ler. */
    | { tipo: "soltar"; lado: Lado; arquivos: File[]; pedido: PeriodoPedido; ilegiveis?: File[] }
    | { tipo: "escrever"; id: number; campos: Escrito }
    | { tipo: "passar"; id: number; pedido: PeriodoPedido }
    | { tipo: "tirar"; id: number }
    | { tipo: "dispensar"; lado: Lado }
    | { tipo: "conferir"; bases: Base[] | undefined }
    | { tipo: "recusar"; mensagem: string; ids?: number[] };

export const NOME_DO_LADO = { a: "Contábil", b: "Fiscal" } as const satisfies Record<Lado, string>;
export const outroLado = (lado: Lado) => LADOS.find((l) => l !== lado)!;
export const doLado = (itens: ParaImportar[], lado: Lado) => itens.filter((i) => i.lado === lado);
const mesmo = (x: File, y: File) => x.name === y.name && x.size === y.size && x.lastModified === y.lastModified;

const comFora = (antes: Importacao, lado: Lado, arquivos: NaoEntrou[]): Importacao => ({
    ...antes,
    fora: { ...antes.fora, [lado]: { vez: antes.fora[lado].vez + 1, arquivos } },
});

/** O que o endereço pede vale mais que o nome do arquivo. */
const periodoSugerido = (arquivo: File, lado: Lado, pedido: PeriodoPedido) => pedido[lado] || periodoDoNome(arquivo.name);

function soltar(antes: Importacao, { lado, arquivos, pedido, ilegiveis = [] }: Extract<Acao, { tipo: "soltar" }>): Importacao {
    const fora: NaoEntrou[] = [];
    let { itens, proximo } = antes;
    for (const arquivo of arquivos) {
        const { name: nome } = arquivo;
        const aqui = doLado(itens, lado);
        const perdido = aqui.find((i) => i.arquivo.name === nome && ilegiveis.includes(i.arquivo));
        if (aqui.some((i) => mesmo(i.arquivo, arquivo) && !ilegiveis.includes(i.arquivo))) fora.push({ nome, motivo: "repetido" });
        else if (perdido) itens = itens.map((i) => (i === perdido ? { ...i, arquivo, recusa: undefined } : i));
        else if (!aceito(nome)) fora.push({ nome, motivo: extensao(nome) === ".pdf" ? "pdf" : "formato" });
        else {
            const novo: ParaImportar = {
                id: proximo++,
                lado,
                arquivo,
                nome: nome.replace(/\.[^.]*$/, ""),
                periodo: periodoSugerido(arquivo, lado, pedido),
                periodoEscrito: false,
                subtipo: "",
                linha: "1",
                coluna: "A",
                aberto: false,
                conferido: false,
            };
            itens = [...itens, novo];
        }
    }
    return comFora({ ...antes, itens, proximo }, lado, fora);
}

const semReferencia = (item: ParaImportar): ParaImportar => ({ ...item, ...item.antesDaReferencia, antesDaReferencia: undefined, referencia: undefined });

function escrever(antes: ParaImportar, campos: Escrito): ParaImportar {
    const item = "referencia" in campos ? semReferencia(antes) : antes;
    const antesDaReferencia = { ...item.antesDaReferencia };
    for (const campo of ["linha", "coluna"] as const) {
        if (campos[campo] === undefined) continue;
        // Junto com a referência, são os dela; sozinhos, são da pessoa.
        if (campos.referencia) antesDaReferencia[campo] = item[campo];
        else delete antesDaReferencia[campo];
    }
    return {
        ...item,
        ...campos,
        antesDaReferencia,
        periodoEscrito: item.periodoEscrito || campos.periodo !== undefined,
        // Abrir "Mais opções" não corrige nada: a recusa do arquivo continua lá.
        recusa: Object.keys(campos).some((c) => c !== "aberto") ? undefined : item.recusa,
    };
}

function passar(antes: Importacao, { id, pedido }: Extract<Acao, { tipo: "passar" }>): Importacao {
    const item = antes.itens.find((i) => i.id === id)!;
    const lado = outroLado(item.lado);
    if (doLado(antes.itens, lado).some((i) => mesmo(i.arquivo, item.arquivo))) {
        return comFora(antes, item.lado, [{ nome: item.arquivo.name, motivo: "repetidoLa" }]);
    }
    // Sem sugestão do lado novo, fica o período que já estava à vista.
    const periodo = (!item.periodoEscrito && periodoSugerido(item.arquivo, lado, pedido)) || item.periodo;
    return { ...antes, itens: [...antes.itens.filter((i) => i !== item), { ...semReferencia(item), lado, periodo, recusa: undefined }] };
}

/** Qualquer ação responde à recusa anterior, que então sai da tela. */
export function importacao(antes: Importacao, acao: Acao): Importacao {
    const agora = { ...antes, recusa: null };
    switch (acao.tipo) {
        case "soltar":
            return soltar(agora, acao);
        case "escrever":
            return { ...agora, itens: agora.itens.map((i) => (i.id === acao.id ? escrever(i, acao.campos) : i)) };
        case "passar":
            return passar(agora, acao);
        case "tirar":
            return { ...agora, itens: agora.itens.filter((i) => i.id !== acao.id) };
        case "dispensar":
            return comFora(agora, acao.lado, []);
        case "conferir":
            return {
                ...agora,
                itens: agora.itens.map((i) => ({
                    ...i,
                    conferido: true,
                    recusa: undefined,
                    aberto: i.aberto || problemaNasOpcoes(problemasDe(i, acao.bases)),
                })),
            };
        case "recusar": {
            const { ids, mensagem } = acao;
            if (!ids?.length) return { ...agora, recusa: mensagem };
            return { ...agora, itens: agora.itens.map((i) => (ids.includes(i.id) ? { ...i, recusa: mensagem } : i)) };
        }
    }
}
