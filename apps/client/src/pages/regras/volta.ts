/**
 * Quem vem de Nova conciliação volta para a entrada do histórico onde está o que preencheu (`guardada.ts`). `volta` diz
 * a quantas páginas ela ficou, e vai de uma regra à outra no estado do endereço.
 */
export type EstadoDaVolta = { volta?: number } | null;

/** O estado do link que leva de Nova conciliação a uma regra. */
export const DE_NOVA_CONCILIACAO: EstadoDaVolta = { volta: 1 };

export const paraOutraRegra = (estado: EstadoDaVolta): EstadoDaVolta => (estado?.volta ? { volta: estado.volta + 1 } : null);
