import type { Lado } from "@/lib/bases";
import api from "@/services/api";
import type { PedidoDeConciliacao } from "@/services/conciliacaoService";

/** Uma coluna da regra que a base não tem com o mesmo nome. A sem título na regra pode vir com `usar` igual a `coluna`: o nome não prova que é a mesma. */
export type ColunaComOutroNome = {
    coluna: string;
    titulo: string;
    papel: "valor" | "soma" | "cancelamento" | "chave" | "estorno";
    regras: EtapaConciliacao[];
    semTitulo?: boolean;
    /** É dinheiro na base da regra: a escolhida também será. */
    dinheiro: boolean;
    /** `lembrada`: já confirmada. `reconhecida`: falta confirmar. `escolher`: `usar` vem nulo. */
    situacao: "lembrada" | "reconhecida" | "escolher";
    usar: string | null;
    tituloUsar: string | null;
    sugestoes: Array<{ coluna: string; titulo: string; exemplos: string[] }>;
};
export type NomesDaBase = { lado: Lado; baseId: number; base: string; colunas: ColunaComOutroNome[] };
/** `impedimentos`: por que as bases de um lado não podem ser juntadas. */
export type ConferenciaDeNomes = { bases: NomesDaBase[]; impedimentos: Array<{ lado: Lado; mensagem: string }> };
export type NomeConfirmado = { baseId: number; coluna: string; usar: string };

/** O que mudou de nome nas bases do pedido. Não grava nada. */
export function conferirNomes(pedido: PedidoDeConciliacao): Promise<{ data: ConferenciaDeNomes }> {
    return api.post("/conciliacoes/nomes/conferir", pedido);
}

/** Enquanto grava, a tela fica travada: sem resposta, ela não pode esperar para sempre. */
const PRAZO_MS = 30_000;

/** Grava todas ou nenhuma, e devolve a nova conferência. */
export function confirmarNomes(pedido: PedidoDeConciliacao & { confirmadas: NomeConfirmado[] }): Promise<{ data: ConferenciaDeNomes }> {
    return api.post("/conciliacoes/nomes", pedido, { timeout: PRAZO_MS });
}

export function esquecerNome(id: number): Promise<unknown> {
    return api.delete(`/nomes-de-coluna/${id}`);
}

/** Por tipo, as regras ativas que acham todas as colunas nas bases, da usada por último à mais antiga. */
export type QueServem = Record<EtapaConciliacao, number[]>;

/** A tela decide sem a resposta, se ela não vier logo. */
const ESPERA_MS = 5_000;

/** Que regras servem para as bases de cada lado. Não grava nada. */
export function fetchRegrasQueServem(a: number[], b: number[]): Promise<{ data: QueServem }> {
    const params = new URLSearchParams([...a.map((id) => ["a", String(id)]), ...b.map((id) => ["b", String(id)])]);
    return api.get("/conciliacoes/regras-que-servem", { params, timeout: ESPERA_MS });
}
