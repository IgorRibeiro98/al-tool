import { nomeDaBase, periodoDaBase, porNome } from "@/lib/bases";
import { importacaoDasRepetidas } from "./nomes";

type Quem = Pick<Base, "tipo" | "subtype"> & { id?: number };

/** O formato de `b` serve para `quem`: é do mesmo lado, já foi lida e, se há subtipo, é do mesmo. */
export const serveDeFormato = (b: Base, quem: Quem) =>
    b.id !== quem.id && b.tipo === quem.tipo && !!b.tabela_sqlite && (!quem.subtype || b.subtype === quem.subtype);

/** As que servem, da mais nova para a mais antiga, com o que distingue cada uma das de mesmo nome. */
export function basesDeFormato(bases: Base[], quem: Quem) {
    const servem = bases
        .filter((b) => serveDeFormato(b, quem))
        .sort((x, y) => (y.periodoChave ?? "").localeCompare(x.periodoChave ?? "") || porNome(x, y));
    const importadas = importacaoDasRepetidas(servem);
    return servem.map((b) => {
        const importada = importadas.get(b.id);
        const detalhe = [periodoDaBase(b) ?? "Sem período", importada && `importada em ${importada}`].filter(Boolean).join(", ");
        return { id: b.id, nome: nomeDaBase(b), detalhe };
    });
}
