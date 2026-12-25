/** Vai com o pedido de criar. O mesmo pedido leva o mesmo: a resposta que se perdeu pode ter sido a de algo criado.
 * Não precisa ser secreto, só não se repetir. */
export const novoIdentificador = () => [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join("-");

/** O app respondeu que não criou. Um erro dele, ou nenhuma resposta, pode ter vindo depois de criar. */
export const naoCriou = (erro: unknown) => {
    const status = (erro as { response?: { status?: number } } | null)?.response?.status;
    return status != null && status < 500;
};
