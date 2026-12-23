export const ETAPAS: ReadonlyArray<{ id: EtapaConciliacao; label: string; hint: string }> = [
    { id: 'estorno', label: 'Estorno', hint: 'Marca os documentos estornados da base contábil' },
    { id: 'cancelamento', label: 'Cancelamento', hint: 'Marca as notas canceladas da base fiscal' },
    { id: 'conciliacao', label: 'Conciliação', hint: 'Compara a base contábil com a fiscal' },
];

export function etapasLabel(etapas?: EtapaConciliacao[] | null): string {
    return ETAPAS.filter((e) => etapas?.includes(e.id)).map((e) => e.label).join(', ') || '-';
}

export function usaBaseContabil(etapas: EtapaConciliacao[]): boolean {
    return etapas.includes('conciliacao') || etapas.includes('estorno');
}

export function usaBaseFiscal(etapas: EtapaConciliacao[]): boolean {
    return etapas.includes('conciliacao') || etapas.includes('cancelamento');
}
