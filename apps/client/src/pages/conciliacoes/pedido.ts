import { LADOS, lendo, type Lado } from "@/lib/bases";
import type { PedidoDeConciliacao } from "@/services/conciliacaoService";
import { emOrdemDeEnvio } from "./basesDaNova";
import { usaLado, type Escolha, type Regras } from "./escolhaInicial";

/** O que se pede ao app, com as regras e as bases como a tela as mostra. `escolha` é a vigente. */
export function montarPedido(escolha: Escolha, marcadas: Record<Lado, Base[]>, regras: Regras, nome: string): PedidoDeConciliacao {
    const { etapas } = escolha;
    const daEtapa = (etapa: EtapaConciliacao) => (etapas.includes(etapa) ? (escolha[etapa] ?? null) : null);
    const enviadas = (lado: Lado) => (usaLado(etapas, lado) ? emOrdemDeEnvio(marcadas[lado]).map((b) => b.id) : []);
    const configMapeamentoId = etapas.includes("conciliacao") ? (escolha.mapeamento ?? null) : null;
    const usadas = [...etapas, ...(configMapeamentoId ? (["mapeamento"] as const) : [])];
    return {
        nome,
        etapas,
        configConciliacaoId: daEtapa("conciliacao"),
        configEstornoId: daEtapa("estorno"),
        configCancelamentoId: daEtapa("cancelamento"),
        configMapeamentoId,
        basesContabeis: enviadas("a"),
        basesFiscais: enviadas("b"),
        mostrado: {
            regras: Object.fromEntries(usadas.map((tipo) => [tipo, regras[tipo].find((r) => r.id === escolha[tipo])])),
            bases: LADOS.filter((l) => usaLado(etapas, l))
                .flatMap((l) => marcadas[l])
                .map((b) => ({ id: b.id, nome: b.nome, periodo: b.periodo, leituras: lendo(b) ? undefined : b.leituras })),
        },
    };
}

/** Os campos das regras que o app compara com o que a tela mostrou (`tela_atrasada.py`). Outros, como `usos`, mudam sozinhos. */
const COMPARADOS = [
    "chaves_contabil",
    "chaves_fiscal",
    "coluna_conciliacao_contabil",
    "coluna_conciliacao_fiscal",
    "inverter_sinal_fiscal",
    "limite_diferenca_imaterial",
    "coluna_a",
    "coluna_b",
    "coluna_soma",
    "coluna_indicador",
    "valor_cancelado",
    "valor_nao_cancelado",
    "mapeamentos",
];

/** O que há numa regra que muda o que ela acha e o que ela faz. */
export function conteudoDaRegra(r: unknown): unknown {
    const regra = (r ?? {}) as Record<string, unknown> & { keys?: { key_identifier: string }[] };
    return [...COMPARADOS.map((campo) => regra[campo]), regra.keys?.map((k) => k.key_identifier)];
}

/** Com isto diferente, o mesmo pedido é outro: repetir o de antes traria a conciliação feita com os dados antigos. */
export const oQueMudaOResultado = ({ regras, bases }: NonNullable<PedidoDeConciliacao["mostrado"]>): unknown => [
    Object.values(regras).map(conteudoDaRegra),
    bases.map((b) => [b.id, b.periodo, b.leituras]),
];
