import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { ELO, NOME } from "@/components/razonete/estilo";
import { RazoneteLinha } from "@/components/razonete/Razonete";
import { useImportar } from "@/hooks/useImportar";
import { BASE_DO_LADO, LADOS, ladoDaBase, linhasDaBase, nomeDaBase, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { LadoDaConta } from "../conciliacoes/LadoDaConta";
import { DA_LISTA } from "./textos";

export const PARA_QUE_SERVE =
    "Uma atribuição acha o par de cada linha pela chave e copia para ela as colunas que só a outra base tem, como o CFOP.";

/** Há bases, mas nenhuma atribuição: o que há de cada lado, para que ela serve e o próximo passo. */
export function NenhumaAtribuicao({ bases }: { bases: Base[] }) {
    const importar = useImportar();
    const doLado = (l: Lado) => bases.filter((b) => ladoDaBase(b) === l);
    const falta = LADOS.find((l) => doLado(l).length === 0);
    const lado = (l: Lado) =>
        l === falta ? (
            <AreaTracejada aoClicar={() => importar(TIPO_DO_LADO[l])} aoSoltar={(arquivos) => importar(TIPO_DO_LADO[l], { arquivos })}>
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                Importar {BASE_DO_LADO[l]}
            </AreaTracejada>
        ) : (
            <LadoDaConta bases={doLado(l).map((b) => ({ ...b, nome: nomeDaBase(b), linhas: linhasDaBase(b) }))} />
        );
    return (
        <RazoneteLinha
            className="[&>*]:py-3.5"
            esquerda={lado("a")}
            direita={<div className="text-right">{lado("b")}</div>}
            centro={
                <>
                    <h2 className={NOME}>{falta ? `Falta uma ${BASE_DO_LADO[falta]}` : "Nenhuma atribuição ainda"}</h2>
                    <p className="mt-0.5 leading-5 text-muted-foreground">{PARA_QUE_SERVE}</p>
                    {!falta && (
                        <Link to="/atribuicoes/new" state={DA_LISTA} className={cn(ELO, "mt-1 inline-flex min-h-7 items-center")}>
                            Nova atribuição
                        </Link>
                    )}
                </>
            }
        />
    );
}
