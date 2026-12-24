import { lazy, type FC, type LazyExoticComponent } from "react";
import { fetchBaseSubtypes } from "@/services/baseService";
import { fetchConfigsCancelamento, fetchConfigsConciliacao, fetchConfigsEstorno, fetchConfigsMapeamento } from "@/services/configsService";
import { fetchKeysPairs } from "@/services/keysPairsService";

/** `id` nulo: a regra ainda não foi salva. `aoSalvar` recebe o id dela, também quando ele não mudou. */
export type FormularioRegra = FC<{ id: number | null; aoSalvar: (id: number) => void; aoExcluir: () => void }>;

/** O que a lista usa de cada regra. O resto do registro é do formulário do tipo. */
export type Gravada = { id: number; nome?: string | null; name?: string; ativa?: boolean | number; created_at?: string | null };

export type Tipo = {
    id: "conciliacao" | "estorno" | "cancelamento" | "mapeamento" | "chaves" | "subtipos";
    grupo: string;
    /** "regra", como em "Excluir regra". */
    nome: string;
    /** "regra de estorno", como em "Criar regra de estorno". */
    oQue: string;
    feminino: boolean;
    /** "o estorno", para o tipo que só olha uma das bases. */
    soUmLado?: string;
    oQueFaz: string;
    /** A mesma chave e os mesmos dados, uma lista de registros, em todas as telas que leem este tipo. */
    chave: string;
    buscar: () => Promise<{ data: unknown }>;
    /** Onde ficavam as telas antigas: `/configs/...`. */
    antigo: string;
    /** Sem formulário, o tipo ainda abre na tela antiga, uma só para todos. Com ele, o endereço antigo leva ao novo. */
    Formulario?: LazyExoticComponent<FormularioRegra>;
};

/** Os tipos de regra, na ordem da lista. É só aqui que um tipo é ligado à tela dele. */
export const TIPOS: Tipo[] = [
    {
        id: "conciliacao",
        grupo: "Conciliação",
        nome: "regra",
        oQue: "regra de conciliação",
        feminino: true,
        oQueFaz: "Diz por quais colunas uma nota é a mesma dos dois lados e qual valor comparar.",
        chave: "configsConciliacao",
        buscar: fetchConfigsConciliacao,
        antigo: "conciliacao",
        Formulario: lazy(() => import("./Conciliacao")),
    },
    {
        id: "estorno",
        grupo: "Estorno",
        nome: "regra",
        oQue: "regra de estorno",
        feminino: true,
        soUmLado: "o estorno",
        oQueFaz: "Marca os lançamentos que outro documento zera.",
        chave: "configsEstorno",
        buscar: fetchConfigsEstorno,
        antigo: "estorno",
        Formulario: lazy(() => import("./Estorno")),
    },
    {
        id: "cancelamento",
        grupo: "Cancelamento",
        nome: "regra",
        oQue: "regra de cancelamento",
        feminino: true,
        soUmLado: "o cancelamento",
        oQueFaz: "Separa as notas canceladas antes de conciliar.",
        chave: "configsCancelamento",
        buscar: fetchConfigsCancelamento,
        antigo: "cancelamento",
        Formulario: lazy(() => import("./Cancelamento")),
    },
    {
        id: "mapeamento",
        grupo: "Mapeamento",
        nome: "mapeamento",
        oQue: "mapeamento",
        feminino: false,
        oQueFaz: "Diz quais colunas ficam juntas no Comparativo.",
        chave: "configsMapeamento",
        buscar: fetchConfigsMapeamento,
        antigo: "mapeamento",
        Formulario: lazy(() => import("./Mapeamento")),
    },
    {
        id: "chaves",
        grupo: "Chaves",
        nome: "par de chaves",
        oQue: "par de chaves",
        feminino: false,
        oQueFaz: "Junta as colunas que identificam a mesma nota dos dois lados.",
        chave: "keysPairs",
        buscar: fetchKeysPairs,
        antigo: "key-pairs",
    },
    {
        id: "subtipos",
        grupo: "Subtipos",
        nome: "subtipo",
        oQue: "subtipo",
        feminino: false,
        oQueFaz: "Separa bases do mesmo tipo, como razão e balancete.",
        chave: "baseSubtypes",
        buscar: fetchBaseSubtypes,
        antigo: "subtypes",
        Formulario: lazy(() => import("./Subtipo")),
    },
];

export const oTipo = (id: Tipo["id"]) => TIPOS.find((t) => t.id === id)!;

/** Onde uma regra abre; `nova`, para criar uma; sem `id`, a primeira do tipo. */
export function enderecoDaRegra(tipo: Tipo | Tipo["id"], id?: number | string): string {
    const { id: nome, Formulario, antigo } = typeof tipo === "string" ? oTipo(tipo) : tipo;
    return Formulario ? ["/regras", nome, id].filter((parte) => parte != null).join("/") : `/configs/${antigo}`;
}

/** O artigo, o pronome ou o particípio no gênero do tipo: `comGenero(tipo, "Nov")` é "Nova" ou "Novo". */
export const comGenero = ({ feminino }: Tipo, comeco: string) => `${comeco}${feminino ? "a" : "o"}`;
/** "Esta regra", "Este subtipo" */
export const esteTipo = ({ nome, feminino }: Tipo) => `${feminino ? "Esta" : "Este"} ${nome}`;
/** "desta regra", "deste subtipo" */
export const deste = ({ nome, feminino }: Tipo) => `${feminino ? "desta" : "deste"} ${nome}`;
/** "A", para começar a frase com a regra. */
export const oArtigo = ({ feminino }: Tipo) => (feminino ? "A" : "O");
