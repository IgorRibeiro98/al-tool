import type { Lado } from "@/lib/bases";
import { inteiro } from "@/lib/formato";
import { emLista } from "@/lib/periodo";
import type { Uso } from "./chavesCadastradas";
import { comGenero, esteTipo, type Tipo } from "./tipos";

export const nomesDaColuna = (nomes: OutroNome[] | undefined, lado: Lado, coluna: string) => (nomes ?? []).filter((n) => n.lado === lado && n.coluna === coluna);

/** Diz todas em que ele também está: Remover o tira delas. */
export const tambemAceita = ({ titulo, vistoEm, tambemEm }: OutroNome) =>
    `Também aceita ${titulo || "uma coluna sem título"}${vistoEm ? `, como em ${vistoEm}` : ""}.${tambemEm.length > 0 ? ` Vale também em ${emLista(tambemEm)}.` : ""}`;

const contar = (n: number, um: string, varios: string) => `${inteiro(n)} ${n === 1 ? um : varios}`;

type Usos = { usos?: number; usos_sem_copia?: number };

/** Sob o título de uma regra que as conciliações usam. */
export const ondeSeUsa = (tipo: Tipo, { usos = 0 }: Usos = {}) =>
    usos > 0
        ? `${comGenero(tipo, "Usad")} em ${contar(usos, "conciliação", "conciliações")}. Mudanças valem a partir da próxima.`
        : `Ainda não foi ${comGenero(tipo, "usad")} em nenhuma conciliação.`;

/** O que perdem as feitas antes de o app guardar uma cópia das regras: elas ainda leem a de agora ao gerar o ZIP. */
const SEM_A_REGRA: Partial<Record<Tipo["id"], string>> = {
    conciliacao: "não vai mais dar para gerar o ZIP",
    mapeamento: "um ZIP novo vai sair sem estes pares",
};

/** A que espera na fila lê a regra quando começa: sem ela, falha (`_conferir_regras`, no backend). */
export function aoExcluirRegra(tipo: Tipo, { usos = 0, usos_sem_copia: antigas = 0 }: Usos = {}): string {
    const esta = esteTipo(tipo).toLowerCase();
    if (usos === 0) return `Nenhuma conciliação usou ${esta}.`;
    const perdem = antigas > 0 && SEM_A_REGRA[tipo.id];
    const feitas = perdem
        ? `Conciliações já feitas continuam abrindo. Em ${inteiro(antigas)} delas, de uma versão antiga do app, ${perdem}.`
        : "Conciliações já feitas não mudam.";
    return `${feitas} Se alguma ainda estiver na fila com ${esta}, ela não vai rodar.`;
}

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

/** "2 regras de conciliação e 1 atribuição" */
export function quantosUsam(usos: Uso[]): string {
    const regras = usos.filter((u) => u.tipo === "conciliacao").length;
    const atribuicoes = usos.length - regras;
    return emLista([regras > 0 && contar(regras, "regra de conciliação", "regras de conciliação"), atribuicoes > 0 && contar(atribuicoes, "atribuição", "atribuições")].filter(Boolean) as string[]);
}

/** `sozinho`: as regras que citam só um dos lados. */
export function ondeSeUsaAChave(usos: Uso[], sozinho: Uso[]): string {
    if (usos.length === 0 && sozinho.length === 0) return "Ainda não é usada em nenhuma regra nem atribuição.";
    return `${usos.length > 0 ? `Usada em ${quantosUsam(usos)}` : `Só um dos lados é usado, em ${quantosUsam(sozinho)}`}. Mudanças valem a partir da próxima.`;
}

const CABEM = 3;
/** "Nota, Nota e valor e mais 4": numa frase, nomes demais ninguém lê. */
export const algunsNomes = (nomes: string[]) => emLista(nomes.length > CABEM + 1 ? [...nomes.slice(0, CABEM), `mais ${inteiro(nomes.length - CABEM)}`] : nomes);
