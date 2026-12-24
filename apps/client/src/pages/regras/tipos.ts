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
    oQueFaz: string;
    /** A mesma chave e os mesmos dados, uma lista de registros, em todas as telas que leem este tipo. */
    chave: string;
    buscar: () => Promise<{ data: unknown }>;
    /** Onde ficam as telas antigas: `/configs/...`. */
    antigo: string;
    /** As telas antigas deste tipo são uma só, sem endereço para cada regra. */
    umaTela?: boolean;
    /** Sem formulário, o tipo ainda abre nas telas antigas. Com ele, o endereço antigo leva ao novo. */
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
    },
    {
        id: "estorno",
        grupo: "Estorno",
        nome: "regra",
        oQue: "regra de estorno",
        feminino: true,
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
        umaTela: true,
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
        umaTela: true,
        Formulario: lazy(() => import("./Subtipo")),
    },
];

export const oTipo = (id: Tipo["id"]) => TIPOS.find((t) => t.id === id)!;

/** Onde uma regra abre; `nova`, para criar uma; sem `id`, a primeira do tipo. */
export function enderecoDaRegra(tipo: Tipo | Tipo["id"], id?: number | string): string {
    const { id: nome, Formulario, antigo, umaTela } = typeof tipo === "string" ? oTipo(tipo) : tipo;
    if (Formulario) return ["/regras", nome, id].filter((parte) => parte != null).join("/");
    if (umaTela || id == null) return `/configs/${antigo}`;
    return `/configs/${antigo}/${id === "nova" ? "new" : id}`;
}

/** O artigo, o pronome ou o particípio no gênero do tipo: `comGenero(tipo, "Nov")` é "Nova" ou "Novo". */
export const comGenero = ({ feminino }: Tipo, comeco: string) => `${comeco}${feminino ? "a" : "o"}`;
/** "Esta regra", "Este subtipo" */
export const esteTipo = ({ nome, feminino }: Tipo) => `${feminino ? "Esta" : "Este"} ${nome}`;
