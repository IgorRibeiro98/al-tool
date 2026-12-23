import type { FC } from 'react';
import { Checkbox } from '@/components/ui/checkbox';

type Props = {
    bases: Base[];
    value: number[];
    onChange: (ids: number[]) => void;
};

// "01/2025" → "2025-01", para dezembro vir antes do janeiro seguinte.
const ordemDoPeriodo = (periodo?: string | null) =>
    (periodo ?? '').trim().replace(/^(\d{1,2})[/-](\d{4})$/, (_, mes: string, ano: string) => `${ano}-${mes.padStart(2, '0')}`);

const nomeDaBase = (b: Base) => b.nome?.trim() || `Base ${b.id}`;

/** Uma ou mais bases do mesmo lado, em ordem de período. */
const SeletorDeBases: FC<Props> = ({ bases, value, onChange }) => {
    const ordenadas = [...bases].sort((a, b) =>
        ordemDoPeriodo(a.periodo).localeCompare(ordemDoPeriodo(b.periodo)) || nomeDaBase(a).localeCompare(nomeDaBase(b)));

    if (ordenadas.length === 0) {
        return <p className="rounded-md border p-3 text-sm text-muted-foreground">Nenhuma base importada deste tipo.</p>;
    }

    const alternar = (id: number) => {
        const marcadas = value.includes(id) ? value.filter((v) => v !== id) : [...value, id];
        // A ordem do envio é a da lista, não a dos cliques.
        onChange(ordenadas.map((b) => b.id).filter((i) => marcadas.includes(i)));
    };

    return (
        <div className="max-h-52 overflow-y-auto rounded-md border p-1">
            {ordenadas.map((b) => (
                <label key={b.id} className="flex cursor-pointer items-center gap-3 rounded-sm px-2 py-2 text-sm hover:bg-muted/50">
                    <Checkbox checked={value.includes(b.id)} onCheckedChange={() => alternar(b.id)} />
                    <span className="min-w-0 flex-1 truncate">{nomeDaBase(b)}</span>
                    <span className="shrink-0 text-muted-foreground">{b.periodo || 'Sem período'}</span>
                </label>
            ))}
        </div>
    );
};

export default SeletorDeBases;
