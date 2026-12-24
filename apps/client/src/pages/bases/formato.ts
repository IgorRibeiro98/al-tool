import { basesParaEscolher } from "@/lib/bases";

type Quem = Pick<Base, "tipo" | "subtype"> & { id?: number };

/** O formato de `b` serve para `quem`: é do mesmo lado, já foi lida e, se há subtipo, é do mesmo. */
export const serveDeFormato = (b: Base, quem: Quem) =>
    b.id !== quem.id && b.tipo === quem.tipo && !!b.tabela_sqlite && (!quem.subtype || b.subtype === quem.subtype);

export const basesDeFormato = (bases: Base[], quem: Quem) => basesParaEscolher(bases.filter((b) => serveDeFormato(b, quem)));
