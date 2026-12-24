import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ELO } from "@/components/razonete/estilo";
import { RazoneteCabecalho, RazoneteLinha } from "@/components/razonete/Razonete";
import { useLerBase } from "@/hooks/useLerBase";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import { importacaoDasRepetidas } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { agruparPorPeriodo } from "./agrupar";
import { CelulaBase } from "./CelulaBase";
import { COLUNAS } from "./colunas";
import { ExcluirBase } from "./ExcluirBase";
import { leituraDe } from "./leitura";
import { LinhaDoPeriodo } from "./LinhaDoPeriodo";
import { nomesUnicos } from "./nomes";
import { RelerBase } from "./RelerBase";

type TabelaBasesProps = {
    /** Sem elas, ainda não chegaram. */
    bases: Base[] | undefined;
    filtro: string;
    aoLimpar: () => void;
    /** A base não existe mais, e a linha dela vai sair. */
    aoSumir: (id: number) => void;
};

type Pergunta = { id: number; nome: string; aberto: boolean };

/** O T: uma linha por período. */
export function TabelaBases({ bases, filtro, aoLimpar, aoSumir }: TabelaBasesProps) {
    const [automatica] = useLeituraAutomatica();
    const { ler, pedida, recusa } = useLerBase((id) => {
        aoSumir(id);
        toast.info("Esta base não existe mais.");
    });
    // `aberto` falso guarda de quem era: a linha some antes de o diálogo sair da tela.
    const [exclusao, setExclusao] = useState<Pergunta | null>(null);
    const [releitura, setReleitura] = useState<Pergunta | null>(null);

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
                                  const pergunta = { id: base.id, nome, aberto: true };
                                  return (
                                      <CelulaBase
                                          key={base.id}
                                          base={base}
                                          nomeUnico={nome}
                                          importada={importadas.get(base.id)}
                                          idDoPeriodo={idDoPeriodo}
                                          leitura={leituraDe(base, { automatica, pedida: pedida(base) })}
                                          recusa={recusa(base)}
                                          aoLer={() => (base.tabela_sqlite ? setReleitura(pergunta) : void ler(base))}
                                          aoExcluir={() => setExclusao(pergunta)}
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
            {releitura && (
                <RelerBase
                    id={releitura.id}
                    nome={releitura.nome}
                    aberto={releitura.aberto}
                    aoFechar={() => setReleitura({ ...releitura, aberto: false })}
                    aoLer={() => {
                        // Pode ter saído da lista com a pergunta aberta: quem diz é o servidor.
                        const base = bases?.find((b) => b.id === releitura.id) ?? { id: releitura.id };
                        void ler(base, { reler: true });
                    }}
                />
            )}
            {exclusao && <ExcluirBase {...exclusao} aoFechar={() => setExclusao({ ...exclusao, aberto: false })} />}
        </>
    );
}
