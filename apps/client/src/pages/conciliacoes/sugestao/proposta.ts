import { quantasLinhas } from "@/lib/bases";
import { inteiro } from "@/lib/formato";
import { contem } from "@/lib/texto";
import type { ConferenciaDeNomes } from "@/services/nomesService";
import type { BaseDaProposta, OpcaoDeValor, ParDeColunas, Proposta, RegraParaSalvar } from "@/services/sugestaoDeRegraService";
import type { OQueProcurar } from "./useSugestao";

/** O que a pessoa mudou na proposta. Nulo: vale o que o app propôs. */
export type Escolhas = {
    /** A chave inteira, com a principal antes. */
    chave: ParDeColunas[] | null;
    /** A coluna que ela está acrescentando à chave, enquanto falta um dos lados. */
    nova: ParDeColunas | null;
    valor: ParDeColunas | null;
    /** "Outra coluna" aberta, com o que já se escolheu nela. */
    outra: ParDeColunas | null;
    /** Vale só para este par de valor. */
    sinal: (ParDeColunas & { inverter: boolean }) | null;
    cancelar: boolean | null;
    cancelado: string | null;
    estornar: boolean | null;
    nome: string | null;
};
export const NADA_MUDOU: Escolhas = {
    chave: null,
    nova: null,
    valor: null,
    outra: null,
    sinal: null,
    cancelar: null,
    cancelado: null,
    estornar: null,
    nome: null,
};

export const VAZIO: ParDeColunas = { a: "", b: "" };
export const completo = (par: ParDeColunas) => !!par.a && !!par.b;
export const mesmoPar = (x: ParDeColunas, y: ParDeColunas) => x.a === y.a && x.b === y.b;
const soAsColunas = ({ a, b }: ParDeColunas): [string, string] => [a, b];

/** A proposta com o que a pessoa mudou por cima. */
export function lerProposta(proposta: Proposta, escolhas: Escolhas) {
    const { clara, opcoes } = proposta.valor;
    const achar = (par: ParDeColunas) => opcoes.find((o) => mesmoPar(o, par));
    const { outra, cancelado } = escolhas;
    // Escolhidas as duas, os campos esperam a contagem delas chegar.
    const escolhendo = outra ? !achar(outra) : opcoes.length === 0;
    const doApp = clara ? opcoes[0] : null;
    const valor = escolhendo ? null : ((escolhas.valor ? achar(escolhas.valor) : doApp) ?? null);
    const { sinal } = escolhas;
    const { cancelamento, estorno } = proposta;
    const valorDeCancelada = (cancelado && cancelamento?.valores.some((v) => v.valor === cancelado) ? cancelado : cancelamento?.cancelado) ?? "";
    return {
        chave: escolhas.chave ?? proposta.chave.map(({ a, b }) => ({ a, b })),
        /** A clara fica sozinha, a não ser que a pessoa escolha outra. */
        opcoes: clara ? opcoes.filter((o) => o === opcoes[0] || o === valor) : opcoes,
        valor,
        /** Os campos para escolher entre todas as colunas de valor estão à vista. */
        escolhendo,
        inverter: valor ? (sinal && mesmoPar(sinal, valor) ? sinal.inverter : valor.inverter) : false,
        cancelar: !!cancelamento && (escolhas.cancelar ?? !!cancelamento.cancelado),
        cancelado: valorDeCancelada,
        estornar: !!estorno && (escolhas.estornar ?? estorno.marcada),
        nome: escolhas.nome ?? proposta.nome,
    };
}
export type Lida = ReturnType<typeof lerProposta>;

/** O estorno proposto soma outra coluna: com este valor, a prova dele é outra. */
export const mudaOEstorno = ({ estorno }: Proposta, valor: ParDeColunas) => !!estorno && estorno.soma !== valor.a;

/** O que contar de novo. Se ela não mexeu nas colunas, a busca é do zero. */
export function oQueProcurar(proposta: Proposta | null, escolhas: Escolhas): OQueProcurar {
    if (!proposta || (!escolhas.chave && !escolhas.valor)) return {};
    return {
        chave: lerProposta(proposta, escolhas).chave.map(soAsColunas),
        ...(escolhas.valor && { valor: soAsColunas(escolhas.valor) }),
    };
}

/** Só com o valor escolhido. */
export function paraSalvar({ bases, cancelamento, estorno }: Proposta, lida: Lida): RegraParaSalvar {
    const doQue = ({ id, leituras }: BaseDaProposta) => ({ id, leituras });
    return {
        nome: lida.nome.trim(),
        bases: { a: doQue(bases.a), b: doQue(bases.b) },
        chave: lida.chave.map(soAsColunas),
        valor: { a: lida.valor!.a, b: lida.valor!.b, inverter: lida.inverter },
        ...(lida.estornar && { estorno: { estornoC: estorno!.estornoC, documento: estorno!.documento, soma: estorno!.soma } }),
        ...(lida.cancelar && { cancelamento: { coluna: cancelamento!.coluna, cancelado: lida.cancelado } }),
    };
}

/** O nome interno da coluna que o app cria a partir de outra. Os mesmos de `colunas_valor.py`. */
const PREFIXOS_DAS_DERIVADAS = ["abs_", "inverter_a_", "inverter_"];

/** A regra escolhida não acha mais da metade das colunas dela nestas bases. */
export function naoEDestasBases(nomes: ConferenciaDeNomes | undefined, regra: ConfigConciliacao | undefined): boolean {
    if (!nomes || !regra) return false;
    const doLado = (chaves: ConfigConciliacao["chaves_contabil"], valor: string | null) => {
        const dela = new Set([...Object.values(chaves ?? {}).flat(), ...(valor ? [valor] : [])]);
        // A conferência fala da origem da ABS e da Inverter: com a origem também na regra, as duas são uma coluna só.
        return [...dela].filter((c) => !PREFIXOS_DAS_DERIVADAS.some((p) => c.startsWith(p) && dela.has(c.slice(p.length)))).length;
    };
    const total = doLado(regra.chaves_contabil, regra.coluna_conciliacao_contabil) + doLado(regra.chaves_fiscal, regra.coluna_conciliacao_fiscal);
    const faltam = nomes.bases.flatMap(({ lado, colunas }) =>
        colunas.filter((c) => c.situacao === "escolher" && c.regras.includes("conciliacao")).map((c) => `${lado} ${c.coluna}`),
    );
    // A que falta em duas bases do mesmo lado é uma só.
    return new Set(faltam).size * 2 > total;
}

// ---------------------------------------------------------------- textos

/** Como o servidor começa a frase, na busca e ao salvar. Não há código para ela. */
export const colunaSumiu = (texto: string) => texto.startsWith("Uma das colunas escolhidas não está mais na base");

type ColunasDoLado = { planilha?: unknown[]; falha?: unknown };
/** Para o campo de coluna, enquanto as opções não chegam. */
export const convite = ({ planilha, falha }: ColunasDoLado) => (planilha ? "Escolha a coluna" : falha ? "Não carregou" : "Carregando");
/** No lugar da escolhida que a proposta não intitula e a planilha não tem. */
export const sumida = ({ planilha }: ColunasDoLado) => (planilha ? "Não está mais na base" : "Carregando");

const comPeriodo = ({ nome, periodo }: BaseDaProposta) => (periodo && !nome.includes(periodo) ? `${nome} ${periodo}` : nome);
export const tituloDaProposta = ({ bases }: Proposta) => `Regra proposta para ${comPeriodo(bases.a)} × ${comPeriodo(bases.b)}`;

/** "9.350 de 9.410 notas existem nas duas bases" */
export function provaDaPrincipal({ emComum, notasA }: Proposta["contagem"]) {
    if (emComum === 0) return "Nenhuma nota existe nas duas bases";
    return `${inteiro(emComum)} de ${inteiro(notasA)} ${notasA === 1 ? "nota" : "notas"} ${emComum === 1 ? "existe" : "existem"} nas duas bases`;
}

const dePeriodo = (titulos: string[]) => titulos.some((t) => contem(t, "periodo"));
export const provaDaProtecao = (titulos: string[]) => (dePeriodo(titulos) ? "separa meses" : null);

/** O que as que protegem a chave fazem juntas. `protecoes`: os títulos de cada uma. */
export function provaDasProtecoes(protecoes: string[][]): string | null {
    if (protecoes.every(dePeriodo)) return null;
    return `${protecoes.length === 1 ? "A segunda coluna evita" : "As outras colunas evitam"} juntar notas diferentes de mesmo número.`;
}

/** `quantas`: as colunas que protegem a chave. */
export function provaDasPerdidas(perdidas: number, quantas: number): string | null {
    if (perdidas === 0 || quantas === 0) return null;
    const notas = perdidas === 1 ? "1 nota deixa" : `${inteiro(perdidas)} notas deixam`;
    return `${notas} de ter par com ${quantas === 1 ? "a coluna que protege" : "as colunas que protegem"} a chave.`;
}

const maisBate = (o: OpcaoDeValor) => Math.max(o.batem, o.trocado);
export function provaDoValor(opcao: OpcaoDeValor, inverter: boolean) {
    const notas = inverter ? opcao.trocado : opcao.batem;
    if (notas === 0) return "não bate em nenhuma nota";
    return `bate em ${inteiro(notas)} ${notas === 1 ? "nota" : "notas"}${inverter ? ", com o sinal trocado" : ""}`;
}
export const deMesmoConteudo = ({ iguaisA: a, iguaisB: b }: OpcaoDeValor) => (a.length + b.length > 0 ? `mesmo conteúdo em ${[...a, ...b].join(", ")}` : null);

/** Por que nenhuma opção de valor vem marcada. As metades são as da busca: ver `engine/valores_da_regra.py`. */
export function porQueEscolher({ valor: { clara, naChave, opcoes }, contagem }: Proposta): string | null {
    if (clara) return null;
    if (opcoes.length === 0) return "Nenhuma coluna de valor bate. Escolha as duas.";
    if (naChave) return "A chave contém o valor: bater aqui não prova nada.";
    const primeira = Math.max(...opcoes.map(maisBate));
    if (primeira === 0) return null; // só há a que a pessoa escolheu, e ela já diz que não bate
    if (primeira * 2 < contagem.emComum) return "A que mais bate não chega à metade das notas em comum. Escolha a certa.";
    const perto = opcoes.filter((o) => maisBate(o) * 2 >= primeira).length;
    return perto > 1 ? "Mais de uma opção bate em muitas notas. Escolha a certa." : null;
}

export function provaDoCancelamento({ valores }: NonNullable<Proposta["cancelamento"]>, cancelado: string) {
    const achado = valores.find((v) => v.valor === cancelado);
    return achado ? `tira ${quantasLinhas(achado.linhas)} da conta` : "Falta dizer qual valor indica a nota cancelada";
}

export function provaDoEstorno({ comPar }: NonNullable<Proposta["estorno"]>) {
    if (comPar === 0) return "Não há estornos nestas bases para confirmar";
    return comPar === 1 ? "anula 1 documento com o estorno dele" : `anula ${inteiro(comPar)} documentos, cada um com o seu estorno`;
}
