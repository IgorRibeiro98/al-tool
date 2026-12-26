import type { Lado } from "@/lib/bases";
import api from "@/services/api";

/** Os nomes internos: a coluna da contábil e a da fiscal. */
export type ParDeColunas = { a: string; b: string };
export type BaseDaProposta = { id: number; nome: string; periodo: string | null; leituras: number };
type ComTitulos = ParDeColunas & { tituloA: string; tituloB: string };
export type PartePropostaDaChave = ComTitulos & { principal: boolean };
export type OpcaoDeValor = ComTitulos & {
    /** Os títulos das colunas de conteúdo idêntico. */
    iguaisA: string[];
    iguaisB: string[];
    /** Em quantas notas o valor bate com o mesmo sinal, e com o trocado. */
    batem: number;
    trocado: number;
    inverter: boolean;
};
/** A regra que os dados sugerem, com a prova de cada parte. As contagens são da chave inteira. */
export type Proposta = {
    bases: Record<Lado, BaseDaProposta>;
    aviso: string | null;
    nome: string;
    /** A principal é a primeira. */
    chave: PartePropostaDaChave[];
    contagem: { notasA: number; emComum: number; linhasA: number; linhasB: number; perdidas: number };
    /** `clara`: a primeira opção pode vir preenchida. `naChave`: a chave da pessoa contém o valor, e bater com ela não prova nada. */
    valor: { clara: boolean; naChave: boolean; opcoes: OpcaoDeValor[] };
    /** `cancelado`: nulo se não dá para saber qual dos valores é o de cancelada. */
    cancelamento: { coluna: string; titulo: string; valores: Array<{ valor: string; linhas: number }>; cancelado: string | null } | null;
    /** `comPar`: quantos documentos a etapa anularia com o estorno deles. */
    estorno: {
        estornoC: string;
        documento: string;
        soma: string;
        titulos: { estornoC: string; documento: string; soma: string };
        citados: number;
        comPar: number;
        marcada: boolean;
    } | null;
};

type ParNoPedido = [a: string, b: string];
/** Sem `chave`, o app a procura. A que vem com `valor` é contada mesmo que não bata. */
export type PedidoDeBusca = { a: number[]; b: number[]; chave?: ParNoPedido[]; valor?: ParNoPedido };
export type EstadoDaBusca = { codigo: string | null } & (
    | { estado: "esperando" | "procurando"; etapa: string; proposta: null; erro: null }
    | { estado: "pronta"; etapa: null; proposta: Proposta; erro: null }
    | { estado: "falhou"; etapa: null; proposta: null; erro: string }
    | { estado: "cancelada"; etapa: null; proposta: null; erro: string | null }
);
/** O `codigo` de quando uma coluna escolhida não está mais na base, na busca e ao salvar. */
export const COLUNA_SUMIU = "COLUNA_SUMIU";

export type RegraParaSalvar = {
    nome: string;
    bases: Record<Lado, Pick<BaseDaProposta, "id" | "leituras">>;
    chave: ParNoPedido[];
    valor: ParDeColunas & { inverter: boolean };
    estorno?: { estornoC: string; documento: string; soma: string };
    cancelamento?: { coluna: string; cancelado: string };
};
/** Os `id` das regras criadas. */
export type RegraSalva = { conciliacao: number; estorno: number | null; cancelamento: number | null };

/** Começa uma busca e cancela a anterior. Não grava nada. */
export function comecarBusca(pedido: PedidoDeBusca): Promise<{ data: { id: string } }> {
    return api.post("/sugestao-de-regra", pedido);
}

/** 404: outra busca tomou o lugar desta, ou o app reiniciou. */
export function lerBusca(id: string): Promise<{ data: EstadoDaBusca }> {
    return api.get(`/sugestao-de-regra/${id}`);
}

export function cancelarBusca(id: string): Promise<unknown> {
    return api.delete(`/sugestao-de-regra/${id}`);
}

/** Enquanto salva, o painel não fecha: sem resposta, ele não pode esperar para sempre. Folgado, porque desistir de um pedido que deu certo faria a pessoa criar a regra duas vezes. */
const PRAZO_MS = 60_000;

/** Cria tudo ou nada. 409: uma das bases mudou depois da busca. */
export function salvarSugestao(regra: RegraParaSalvar): Promise<{ data: RegraSalva }> {
    return api.post("/sugestao-de-regra/salvar", regra, { timeout: PRAZO_MS });
}
