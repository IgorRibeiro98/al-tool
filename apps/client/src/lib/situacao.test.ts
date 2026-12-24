import { expect, it } from "vitest";
import { semLado } from "./situacao";

it.each([
    ["Não encontrado", "a", "só existe na contábil"],
    ["Não encontrado", "b", "só existe na fiscal"],
    ["Conciliado_Estorno", "a", "estornada"],
    ["Documentos estornados", "a", "estorno sem par"],
    ["NF Cancelada", "b", "cancelada"],
    ["Valor ilegível", "a", "valor ilegível"],
    ["Sem chave", "b", "sem o dado da chave"],
    [null, "a", "sem marca"],
    ["", "b", "sem marca"],
    ["Outro grupo", "a", "Outro grupo"],
] as const)("nota do grupo %s que está só na base %s", (grupo, existeEm, texto) => {
    expect(semLado(grupo, existeEm)).toBe(texto);
});
