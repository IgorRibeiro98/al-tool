/**
 * Quem veio de outra tela corrigir uma regra volta para a entrada do histórico em que ela ficou. De Nova conciliação e de
 * Nova atribuição, é onde está o que foi preenchido. `volta` diz a quantas páginas ela está, e vai de uma regra à outra no
 * estado do endereço.
 */
export type EstadoDaVolta = { volta?: number; de?: "nova" | "lista" | "rodada" | "regra" | "atribuicao" } | null;

/** O estado do link que leva de Nova conciliação a uma regra. */
export const DE_NOVA_CONCILIACAO: EstadoDaVolta = { volta: 1, de: "nova" };
/** Da lista, na que não rodou. */
export const DE_CONCILIACOES: EstadoDaVolta = { volta: 1, de: "lista" };
/** Da tela da que não rodou. */
export const DA_CONCILIACAO: EstadoDaVolta = { volta: 1, de: "rodada" };

/** De Nova atribuição, para criar ou corrigir uma chave. */
export const DE_NOVA_ATRIBUICAO: EstadoDaVolta = { volta: 1, de: "atribuicao" };

/** De uma regra, para criar a chave que falta nela. O caminho de volta que ela já tinha fica na página dela. */
export const DA_REGRA: EstadoDaVolta = { volta: 1, de: "regra" };

export const paraOutraRegra = (estado: EstadoDaVolta): EstadoDaVolta => (estado?.volta ? { ...estado, volta: estado.volta + 1 } : null);
