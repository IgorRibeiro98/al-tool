import { Link, useLocation } from "react-router-dom";
import { ELO } from "@/components/razonete/estilo";
import { LADOS, NOME_DO_LADO } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { enderecoDaRegra } from "./tipos";
import type { quemMaisMuda, UsosDaChave } from "./usosDaChave";
import { paraOutraRegra } from "./volta";

/** Na pergunta de salvar uma chave que divide um lado com outras. */
export const QuemMaisMuda = ({ onde, quem, lados, alcance }: NonNullable<ReturnType<typeof quemMaisMuda>>) => (
    <>
        <p>O que muda {onde} vale também para:</p>
        <ul className="my-1.5 max-h-52 list-disc overflow-y-auto pl-5 [overflow-wrap:anywhere]">
            {quem.map(({ nome, dito }, i) => (
                <li key={i}>
                    <b className="font-semibold">{nome}</b>
                    {dito && ` ${dito}`}
                </li>
            ))}
        </ul>
        <p>
            Mudar só esta cria {lados.length === 2 ? "dois lados novos" : `um lado ${NOME_DO_LADO[lados[0]]} novo`} para ela e deixa {quem.length === 1 ? "a outra" : "as outras"} como{" "}
            {quem.length === 1 ? "está" : "estão"}.
        </p>
        {alcance && <p className="mt-1.5">Mudar todas chega a {alcance}. Vale a partir da próxima.</p>}
    </>
);

/** Embaixo do T: cada regra e cada atribuição, com o caminho até ela. */
export function OndeEhUsada({ usos, sozinho, avulsa }: UsosDaChave & { avulsa: boolean }) {
    const { state } = useLocation();
    const umLado = avulsa ? [] : LADOS.flatMap((l) => sozinho[l].map((uso) => ({ uso, detalhe: `, só o lado ${NOME_DO_LADO[l]}` })));
    const todos = [...usos.map((uso) => ({ uso, detalhe: "" })), ...umLado];
    if (todos.length === 0) return null;
    return (
        <section aria-labelledby="onde-e-usada" className="mx-5 mt-5 max-w-[75ch] leading-5">
            <h2 id="onde-e-usada" className="font-[650] tracking-normal">
                Onde é usada
            </h2>
            {usos.length > 0 && <p className="text-muted-foreground">Enquanto estiver em uso, ela não pode ser excluída.</p>}
            <ul className="mt-1">
                {todos.map(({ uso, detalhe }) => {
                    const regra = uso.tipo === "conciliacao";
                    return (
                        <li key={`${uso.tipo} ${uso.id}${detalhe}`} className="[overflow-wrap:anywhere]">
                            <Link
                                to={regra ? enderecoDaRegra("conciliacao", uso.id) : `/atribuicoes/${uso.id}`}
                                state={regra ? paraOutraRegra(state) : undefined}
                                className={cn(ELO, "inline-flex min-h-7 items-center")}
                            >
                                {uso.nome}
                            </Link>
                            <span className="text-muted-foreground">{detalhe || (regra ? ", regra de conciliação" : ", atribuição")}</span>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
