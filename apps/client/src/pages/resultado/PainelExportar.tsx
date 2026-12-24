import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useExportacao } from "@/hooks/useExportacao";
import { mensagemDoErro, useRodada } from "@/hooks/useNotas";
import { usaBaseContabil, usaBaseFiscal } from "@/lib/etapas";
import { cn } from "@/lib/utils";
import type { ExportSheet } from "@/services/conciliacaoService";
import { useId, useState } from "react";

type Planilha = { id: ExportSheet; nome: string; detalhe: string };

/** Só as que a rodada tem: a base que ela usou, e o Comparativo se ela comparou as duas. */
function planilhasDe(etapas: EtapaConciliacao[]): Planilha[] {
    const comparou = etapas.includes("conciliacao");
    const situacao = "com a situação de cada linha";
    return [
        ...(comparou ? [{ id: "comparativo", nome: "Comparativo", detalhe: "Contábil e fiscal na mesma planilha" } as const] : []),
        ...(usaBaseContabil(etapas) ? [{ id: "base_a", nome: "Base contábil", detalhe: `Base_A, ${situacao}` } as const] : []),
        ...(usaBaseFiscal(etapas)
            ? [{ id: "base_b", nome: "Base fiscal", detalhe: comparou ? "Base_B, a mais pesada das três" : `Base_B, ${situacao}` } as const]
            : []),
    ];
}

/**
 * Escolher as planilhas e gerar o ZIP. Quem usa mantém o componente montado: é ele que espera a exportação pedida, e
 * a baixa quando termina, também com o painel fechado.
 */
export function PainelExportar({ jobId, aberto, aoFechar }: { jobId: number; aberto: boolean; aoFechar: () => void }) {
    const rodada = useRodada(jobId, aberto);
    const job = rodada.data?.job;
    const exportacao = useExportacao(jobId, job?.nome || `Conciliação ${jobId}`, aberto);
    const { andamento, baixando, falha, baixado } = exportacao;
    const planilhas = planilhasDe(job?.etapas ?? []);
    const comparou = planilhas[0]?.id === "comparativo";
    const [escolha, setEscolha] = useState<ExportSheet[] | null>(null);
    const marcadas = escolha ?? planilhas.filter((p) => !comparou || p.id === "comparativo").map((p) => p.id);
    const id = useId();

    // Travado de verdade, ou fora da tela, o botão perderia o foco no clique que o travou.
    const travavel = "h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50";
    const espera = { "aria-disabled": !!andamento, className: travavel };
    if (!job && rodada.errorUpdateCount > 0) {
        return (
            <PainelLateral titulo="Exportar" aberto={aberto} aoFechar={aoFechar}>
                <div role="alert" className="[overflow-wrap:anywhere]">
                    <p className="font-semibold">Não foi possível abrir a conciliação</p>
                    <p className="mt-0.5">
                        {rodada.isFetching ? "Tentando de novo" : (mensagemDoErro(rodada.error) ?? "O programa não respondeu.")}
                    </p>
                </div>
                <Button
                    variant="outline"
                    className={cn("mt-4", travavel)}
                    aria-disabled={rodada.isFetching}
                    onClick={() => !rodada.isFetching && void rodada.refetch()}
                >
                    Tentar de novo
                </Button>
            </PainelLateral>
        );
    }
    return (
        <PainelLateral
            titulo="Exportar"
            aberto={aberto}
            aoFechar={aoFechar}
            rodape={
                <>
                    {exportacao.temZip && (!andamento || baixando) && (
                        <Button variant="outline" {...espera} onClick={() => !andamento && exportacao.baixar()}>
                            Baixar o último
                        </Button>
                    )}
                    <Button
                        {...espera}
                        disabled={marcadas.length === 0}
                        onClick={() => !andamento && exportacao.gerar(planilhas.map((p) => p.id).filter((p) => marcadas.includes(p)))}
                    >
                        Gerar ZIP
                    </Button>
                </>
            }
        >
            <p className="text-muted-foreground">As planilhas marcadas saem juntas, num ZIP.</p>
            <div role="group" aria-label="Planilhas" className="-mx-2.5 mt-3 space-y-0.5">
                {planilhas.map(({ id: planilha, nome, detalhe }, i) => {
                    const marcada = marcadas.includes(planilha);
                    return (
                        <label
                            key={planilha}
                            className={cn(
                                "flex gap-2.5 rounded-md p-2.5 leading-5",
                                marcada ? "bg-primary/[.13]" : "hover:bg-muted",
                                andamento && "opacity-60",
                            )}
                        >
                            <Checkbox
                                className="mt-0.5"
                                aria-label={nome}
                                aria-describedby={`${id}-${i}`}
                                checked={marcada}
                                disabled={!!andamento}
                                onCheckedChange={(sim) =>
                                    setEscolha(sim ? [...marcadas, planilha] : marcadas.filter((p) => p !== planilha))
                                }
                            />
                            <span className="min-w-0">
                                <span className="block font-semibold">{nome}</span>
                                <span id={`${id}-${i}`} className="block text-[13px]">
                                    {detalhe}
                                </span>
                            </span>
                        </label>
                    );
                })}
            </div>
            {comparou && (
                <p className="mt-4 text-[13px] leading-5 text-muted-foreground">
                    No Comparativo, o valor fiscal sai com o sinal que faz a soma ser contábil menos fiscal.
                </p>
            )}
            {andamento && (
                <div className="mt-5">
                    <div className="flex justify-between gap-3 leading-5">
                        <p role="status" className="font-semibold">
                            {andamento.texto}
                        </p>
                        <span className="text-muted-foreground">{andamento.porcento}%</span>
                    </div>
                    <div
                        role="progressbar"
                        aria-label="Exportação"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={andamento.porcento}
                        className="mt-1.5 h-2 bg-muted"
                    >
                        <div className="h-full bg-primary transition-[width] duration-180" style={{ width: `${andamento.porcento}%` }} />
                    </div>
                </div>
            )}
            {falha && (
                <div role="alert" className="mt-5 [overflow-wrap:anywhere]">
                    <p className="font-semibold">{falha.oQue}</p>
                    <p className="mt-0.5">{falha.motivo}</p>
                </div>
            )}
            {!andamento && !falha && baixado && (
                <p role="status" className="mt-5 [overflow-wrap:anywhere]">
                    <span className="font-semibold">Baixado:</span> {baixado}
                </p>
            )}
        </PainelLateral>
    );
}
