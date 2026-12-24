/**
 * Quem veio de outra tela corrigir uma regra volta para a entrada do histórico em que ela ficou. De Nova conciliação, é
 * onde está o que foi preenchido (`guardada.ts`). `volta` diz a quantas páginas ela está, e vai de uma regra à outra no
 * estado do endereço.
 */
export type EstadoDaVolta = { volta?: number; de?: "nova" | "lista" | "rodada" } | null;

/** O estado do link que leva de Nova conciliação a uma regra. */
export const DE_NOVA_CONCILIACAO: EstadoDaVolta = { volta: 1, de: "nova" };
/** Da lista, na que não rodou. */
export const DE_CONCILIACOES: EstadoDaVolta = { volta: 1, de: "lista" };
/** Da tela da que não rodou. */
export const DA_CONCILIACAO: EstadoDaVolta = { volta: 1, de: "rodada" };

export const paraOutraRegra = (estado: EstadoDaVolta): EstadoDaVolta => (estado?.volta ? { ...estado, volta: estado.volta + 1 } : null);
