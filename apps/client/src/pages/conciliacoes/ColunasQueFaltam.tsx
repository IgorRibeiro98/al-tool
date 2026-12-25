import { CaminhosDasRegras } from "./CaminhosDasRegras";
import type { Falta } from "./faltas";
import { Problema } from "./Problema";

/** As colunas que faltam numa base, com o caminho para cada regra que pede alguma delas. */
export function ColunasQueFaltam({ id, faltas, className }: { id?: string; faltas: Falta[]; className?: string }) {
    return (
        <Problema id={id} className={className}>
            {faltas.map((f) => (
                <p key={f.mensagem}>{f.mensagem}</p>
            ))}
            <CaminhosDasRegras regras={faltas.flatMap((f) => f.regras)} sozinha="Corrigir as regras" />
        </Problema>
    );
}
