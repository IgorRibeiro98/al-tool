import { inteiro } from "@/lib/formato";

const contar = (n: number, um: string, varios: string) => `${inteiro(n)} ${n === 1 ? um : varios}`;

/** Sob o título de uma regra que as conciliações usam. */
export const ondeSeUsa = (usos = 0) =>
    usos > 0 ? `Usada em ${contar(usos, "conciliação", "conciliações")}. Mudanças valem a partir da próxima.` : "Ainda não foi usada em nenhuma conciliação.";

/** A que espera na fila lê a regra quando começa: sem ela, falha (`_conferir_regras`, no backend). */
export const aoExcluirRegra = (usos = 0) =>
    usos > 0
        ? "Conciliações já feitas não mudam. Se alguma ainda estiver na fila com esta regra, ela não vai rodar."
        : "Nenhuma conciliação usou esta regra.";

const quemTem = ({ bases, chaves }: BaseSubtype) => [bases > 0 && contar(bases, "base", "bases"), chaves > 0 && contar(chaves, "chave", "chaves")].filter(Boolean);

export function ondeSeUsaOSubtipo(subtipo: BaseSubtype): string {
    const quem = quemTem(subtipo);
    if (quem.length === 0) return "Nenhuma base e nenhuma chave usam este subtipo.";
    return `Usado em ${quem.join(" e ")}. O nome novo vale para ${subtipo.bases + subtipo.chaves === 1 ? "ela" : "elas"} também.`;
}

export function aoExcluirSubtipo(subtipo: BaseSubtype): string {
    const quem = quemTem(subtipo);
    if (quem.length === 0) return "Nenhuma base e nenhuma chave usam este subtipo.";
    const uma = subtipo.bases + subtipo.chaves === 1;
    return `${quem.join(" e ")} ${uma ? "usa este subtipo e continua" : "usam este subtipo e continuam"} com esse nome.`;
}
