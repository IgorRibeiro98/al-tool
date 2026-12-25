import { data, dataEHora } from "./formato";

type Criado = { id: number; nome: string; created_at?: string | null };

/** Para distinguir os de mesmo nome, quando cada um foi criado; com a hora, se foi no mesmo dia de outro. */
export function criacaoDosRepetidos(itens: Criado[]): Map<number, string> {
    const porNome = new Map<string, Criado[]>();
    for (const item of itens) porNome.set(item.nome, [...(porNome.get(item.nome) ?? []), item]);
    const criados = new Map<number, string>();
    for (const iguais of porNome.values()) {
        if (iguais.length < 2) continue;
        const dias = iguais.map((i) => data(i.created_at));
        iguais.forEach((item, i) => {
            const sozinhoNoDia = dias.filter((d) => d === dias[i]).length === 1;
            const quando = sozinhoNoDia ? dias[i] : dataEHora(item.created_at);
            if (quando) criados.set(item.id, quando);
        });
    }
    return criados;
}
