import { expect, it } from "vitest";
import { quantasDoGrupo, semLado } from "./situacao";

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

it.each([
    ["Encontrado com diferença, BASE A MAIOR", "1 com contábil maior", "1.077 com contábil maior"],
    ["Encontrado com diferença, BASE B MAIOR", "1 com fiscal maior", "1.077 com fiscal maior"],
    ["Diferença Imaterial", "1 com diferença imaterial", "1.077 com diferença imaterial"],
    ["Não encontrado", "1 não encontrada", "1.077 não encontradas"],
    ["Sem chave", "1 sem o dado da chave", "1.077 sem o dado da chave"],
    ["Documentos estornados", "1 estorno sem par", "1.077 estornos sem par"],
    ["NF Cancelada", "1 cancelada", "1.077 canceladas"],
    ["Valor ilegível", "1 valor ilegível", "1.077 valores ilegíveis"],
    ["Conciliado", "1 conciliada", "1.077 conciliadas"],
    ["Conciliado_Estorno", "1 estornada", "1.077 estornadas"],
    ["", "1 sem marca", "1.077 sem marca"],
    ["Outro grupo", "1 em Outro grupo", "1.077 em Outro grupo"],
])("conta as notas do grupo %s", (grupo, uma, varias) => {
    expect([quantasDoGrupo(grupo, 1), quantasDoGrupo(grupo, 1077)]).toEqual([uma, varias]);
});
