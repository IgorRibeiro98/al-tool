import { useMemo, useState } from "react";
import { ELO } from "@/components/razonete/estilo";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { useLerBase } from "@/hooks/useLerBase";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import { cn } from "@/lib/utils";
import { agruparPorPeriodo } from "./agrupar";
import { CelulaBase } from "./CelulaBase";
import { COLUNAS } from "./colunas";
import { ExcluirBase } from "./ExcluirBase";
import { leituraDe } from "./leitura";
import { LinhaDoPeriodo } from "./LinhaDoPeriodo";
import { importacaoDasRepetidas, nomesUnicos } from "./nomes";

type TabelaBasesProps = {
    /** Sem elas, ainda não chegaram. */
    bases: Base[] | undefined;
    filtro: string;
    aoLimpar: () => void;
};

/** O T: uma linha por período. */
export function TabelaBases({ bases, filtro, aoLimpar }: TabelaBasesProps) {
    const [automatica] = useLeituraAutomatica();
    const { ler, pedida, recusa } = useLerBase();
    // `aberto` falso guarda de quem era: a linha some antes de o diálogo sair da tela.
    const [exclusao, setExclusao] = useState<{ id: number; nome: string; aberto: boolean } | null>(null);

    const periodos = useMemo(() => agruparPorPeriodo(bases ?? [], filtro), [bases, filtro]);
    const nomes = useMemo(() => nomesUnicos(bases ?? []), [bases]);
    const importadas = useMemo(() => importacaoDasRepetidas(bases ?? []), [bases]);

    return (
        <>
            <div role="table" aria-label="Bases" aria-busy={!bases}>
                <RazoneteCabecalho colunas={COLUNAS} esquerda="Contábil" centro="Período" direita="Fiscal" />
                {bases
                    ? periodos.map((periodo) => (
                          <LinhaDoPeriodo
                              key={periodo.chave}
                              periodo={periodo}
                              celula={(base, idDoPeriodo) => {
                                  const nome = nomes.get(base.id)!;
                                  return (
                                      <CelulaBase
                                          key={base.id}
                                          base={base}
                                          nomeUnico={nome}
                                          importada={importadas.get(base.id)}
                                          idDoPeriodo={idDoPeriodo}
                                          leitura={leituraDe(base, { automatica, pedida: pedida(base) })}
                                          recusa={recusa(base)}
                                          aoLer={() => void ler(base)}
                                          aoExcluir={() => setExclusao({ id: base.id, nome, aberto: true })}
                                      />
                                  );
                              }}
                          />
                      ))
                    : [0, 1, 2, 3].map((i) => <RazoneteLinha key={i} colunas={COLUNAS} className="h-[60px]" />)}
            </div>
            {bases && periodos.length === 0 && (
                <div className="flex flex-wrap items-center gap-x-3 px-4 py-3">
                    <p role="status" className="min-w-0 leading-5 [overflow-wrap:anywhere]">
                        Nenhuma base com “{filtro.trim()}” no nome.
                    </p>
                    <button type="button" onClick={aoLimpar} className={cn(ELO, "min-h-7")}>
                        Limpar filtro
                    </button>
                </div>
            )}
            {exclusao && <ExcluirBase {...exclusao} aoFechar={() => setExclusao({ ...exclusao, aberto: false })} />}
        </>
    );
}
