import { BASE_DO_LADO, importacaoDasRepetidas, ladoDaBase, nomeDaBase, periodoDaBase } from "@/lib/bases";

/** Para falar de uma base fora da linha dela: só o nome ou, se ele se repete, com o que for preciso para distingui-la. */
export function nomesUnicos(bases: Base[]): Map<number, string> {
    const importadas = importacaoDasRepetidas(bases);
    const formas = new Map(
        bases.map((b) => {
            const importada = importadas.get(b.id);
            const partes = [nomeDaBase(b), periodoDaBase(b) ?? "sem período", BASE_DO_LADO[ladoDaBase(b)], ...(importada ? [`importada em ${importada}`] : [])];
            return [b.id, partes.map((_, i) => partes.slice(0, i + 1).join(", "))];
        }),
    );
    const vezes = new Map<string, number>();
    for (const forma of [...formas.values()].flat()) vezes.set(forma, (vezes.get(forma) ?? 0) + 1);
    return new Map([...formas].map(([id, dela]) => [id, dela.find((forma) => vezes.get(forma) === 1) ?? dela[dela.length - 1]]));
}

/** O `id` do elemento com o nome dela, na lista. */
export const idDoNome = (id: number) => `base-${id}`;
