/** Uma descrição para cada nome de base: "Razão 223, 10/2025 e 11/2025". */
export function descreverBases(bases: BaseDoJob[]): string[] {
    const nomes = [...new Set(bases.map((b) => b.nome))];
    return nomes.map((nome) => {
        const periodos = bases.flatMap((b) => (b.nome === nome && b.periodo) || []);
        const ultimo = periodos.pop();
        return [nome, ultimo && [periodos.join(", "), ultimo].filter(Boolean).join(" e ")].filter(Boolean).join(", ");
    });
}
