import { TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { numeroDaColuna } from "@/lib/colunaDaPlanilha";
import { serveDeFormato } from "./formato";

/** Um arquivo que ainda não foi importado, com o que a pessoa disse dele. Os campos ficam como foram digitados. */
export type ParaImportar = {
    id: number;
    lado: Lado;
    arquivo: File;
    nome: string;
    periodo: string;
    /** O período é da pessoa. Até ela mexer nele, é o que o endereço ou o nome do arquivo dizem. */
    periodoEscrito: boolean;
    /** "": nenhum. */
    subtipo: string;
    /** A base de que o formato vem. */
    referencia?: number;
    linha: string;
    coluna: string;
    /** O que a referência trocou nesses dois, para devolver quando ela sair. O que a pessoa escreve por cima fica. */
    antesDaReferencia?: Partial<Record<"linha" | "coluna", string>>;
    /** "Mais opções" está à vista. */
    aberto: boolean;
    /** Já passou por uma tentativa de enviar: a partir daí, o que falta nele aparece. */
    conferido: boolean;
    /** Por que o servidor o recusou. */
    recusa?: string;
};

/** Do elemento que mostra o arquivo na tela. */
export const idDoItem = (id: number) => `para-importar-${id}`;

export type Escrito = Partial<Pick<ParaImportar, "nome" | "periodo" | "subtipo" | "referencia" | "linha" | "coluna" | "aberto">>;

/** A última linha de uma planilha do Excel. */
const ULTIMA_LINHA = 1_048_576;

/** Vazia, vale a primeira, como no servidor. */
const linhaDe = ({ linha }: ParaImportar) => {
    const texto = linha.trim() || "1";
    const numero = /^\d+$/.test(texto) ? Number(texto) : 0;
    return numero >= 1 && numero <= ULTIMA_LINHA ? numero : null;
};
const colunaDe = ({ coluna }: ParaImportar) => numeroDaColuna(coluna.trim() || "A");

export type Problemas = Partial<Record<"nome" | "periodo" | "referencia" | "linha" | "coluna", string>>;

/** `bases`: as que existem agora, se já se sabe quais são. */
export function problemasDe(item: ParaImportar, bases: Base[] | undefined): Problemas {
    const quem = { tipo: TIPO_DO_LADO[item.lado], subtype: item.subtipo };
    const sumiu = item.referencia != null && bases && !bases.some((b) => b.id === item.referencia && serveDeFormato(b, quem));
    return {
        ...(!item.nome.trim() && { nome: "Dê um nome à base." }),
        ...(!item.periodo.trim() && { periodo: "Diga o período, como 11/2025." }),
        ...(sumiu && { referencia: "A base escolhida não existe mais." }),
        ...(linhaDe(item) == null && { linha: "Diga o número da linha, a partir de 1." }),
        ...(colunaDe(item) == null && { coluna: "Diga a letra da coluna, de A a XFD." }),
    };
}

export const temProblema = (problemas: Problemas) => Object.keys(problemas).length > 0;
/** Algum está dentro de "Mais opções". */
export const problemaNasOpcoes = ({ referencia, linha, coluna }: Problemas) => !!(referencia || linha || coluna);

/** Cada campo uma vez por arquivo, na mesma ordem: é pela posição que o servidor os junta. */
export function montarEnvio(itens: ParaImportar[]): FormData {
    const dados = new FormData();
    for (const item of itens) {
        dados.append("tipo", TIPO_DO_LADO[item.lado]);
        dados.append("nome", item.nome.trim());
        dados.append("periodo", item.periodo.trim());
        dados.append("subtype", item.subtipo);
        dados.append("reference_base_id", item.referencia ? String(item.referencia) : "");
        dados.append("arquivo", item.arquivo);
        dados.append("header_linha_inicial", String(linhaDe(item) ?? 1));
        dados.append("header_coluna_inicial", String(colunaDe(item) ?? 1));
    }
    return dados;
}

/** O arquivo de que a mensagem fala. Nenhum, se ela serve para mais de um. */
export function arquivoCitado(mensagem: string, itens: ParaImportar[]): ParaImportar | undefined {
    // "novo razao.xlsx" também contém "razao.xlsx": o citado é o de nome mais comprido.
    const citados = itens.filter((i) => mensagem.includes(i.arquivo.name)).sort((x, y) => y.arquivo.name.length - x.arquivo.name.length);
    return citados[1]?.arquivo.name === citados[0]?.arquivo.name ? undefined : citados[0];
}
