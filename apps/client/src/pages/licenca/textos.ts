import type { Licenca } from "@/hooks/useLicenca";
import { data } from "@/lib/formato";

const respostaDe = (erro: unknown) => (erro as { response?: { data?: { error?: unknown } } })?.response;

const DE_NOVO = "Tente de novo. Se continuar assim, fale com o suporte.";
const SEM_RESPOSTA = "O app não respondeu. Veja se ele ainda está aberto e tente de novo.";

export const FALTA_A_CHAVE = "Digite a chave de licença.";
export const NAO_CONFIRMOU = `O servidor de licenças respondeu, mas não confirmou a ativação. ${DE_NOVO}`;
export const JA_VENCIDA = "O servidor aceitou a chave, mas a licença consta como vencida. Fale com o suporte.";

const CODIGOS = new Map([
    ["missing_license_key", FALTA_A_CHAVE],
    ["activation_response_missing_token", NAO_CONFIRMOU],
    ["LICENSE_API_BASE_URL not configured", "Esta instalação do app não está preparada para ativar licenças. Fale com o suporte."],
]);

/** O que o Python diz quando nem houve resposta: sem rede, conexão que cai, tempo esgotado. */
const SEM_CONEXAO = /urlopen error|timed out|\[(?:Errno|WinError) \d+\]|closed connection|IncompleteRead/i;

/**
 * Por que a chave não foi ativada. Da recusa do servidor o backend só repassa o número HTTP, e não o motivo: por isso
 * uma frase só, com o que pode ser.
 */
export function porQueNaoAtivou(erro: unknown): string {
    const resposta = respostaDe(erro);
    if (!resposta) return SEM_RESPOSTA;
    const motivo = String(resposta.data?.error ?? "");
    const conhecido = CODIGOS.get(motivo);
    if (conhecido) return conhecido;
    const http = Number(/^HTTP Error (\d+)/.exec(motivo)?.[1]);
    if (http >= 400 && http < 500 && http !== 408 && http !== 429)
        return "O servidor de licenças recusou a ativação. Confira se a chave está igual à do e-mail da compra. Se estiver, ela pode já estar em uso em outro computador, ter vencido ou ter sido revogada: fale com o suporte.";
    if (http) return "O servidor de licenças não está conseguindo atender. Espere alguns minutos e tente de novo.";
    if (SEM_CONEXAO.test(motivo))
        return "Não foi possível falar com o servidor de licenças. Veja se este computador está com internet e tente de novo.";
    return `O app não conseguiu concluir a ativação. ${DE_NOVO}`;
}

/** O backend só responde "internal_error" aqui, que não diz nada a quem lê. */
export const porQueNaoVerificou = (erro: unknown) =>
    `Não foi possível verificar. ${respostaDe(erro) ? "O app encontrou um erro que não soube explicar. Tente de novo." : SEM_RESPOSTA}`;

/** Passar do prazo sem internet também bloqueia, e aí a licença não venceu nem foi revogada. */
export function porQueBloqueou({ status, expiresAt }: Licenca = {}) {
    if (status === "blocked_offline")
        return {
            titulo: "Sua licença precisa ser confirmada",
            texto: "O app ficou tempo demais sem confirmar a licença pela internet. Com internet, digite a chave de novo.",
        };
    const ate = status === "expired" && data(expiresAt);
    return {
        titulo: "Sua licença expirou ou foi revogada",
        texto: `${ate ? `Ela valeu até ${ate}. ` : ""}Fale com o suporte para renovar e depois digite a chave de novo.`,
    };
}
