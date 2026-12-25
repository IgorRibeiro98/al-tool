import type { ReactNode } from "react";

export type Fato = { nome: string; ditos: ReactNode[] };

/** O que uma rodada usou, num painel. O que não tem nada a dizer não entra. */
export function Fatos({ fatos }: { fatos: Fato[] }) {
    return (
        <dl>
            {fatos
                .filter(({ ditos }) => ditos.length > 0)
                .map(({ nome, ditos }) => (
                    <div key={nome} className="border-b py-2.5 leading-5 last:border-0 [overflow-wrap:anywhere]">
                        <dt className="text-[13px] text-muted-foreground">{nome}</dt>
                        {ditos.map((dito, i) => (
                            <dd key={i}>{dito}</dd>
                        ))}
                    </div>
                ))}
        </dl>
    );
}
