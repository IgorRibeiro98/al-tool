import { ExcluirConciliacao } from "../resultado/ExcluirConciliacao";
import { PainelExportar } from "../resultado/PainelExportar";
import { PainelRodada } from "../resultado/PainelRodada";
import { tituloDe } from "./textos";

export type Acao = "rodada" | "exportar" | "excluir";

/** `aberto` falso guarda de quem era: o painel ainda está saindo da tela. */
export type Painel = { acao: Acao; job: JobConciliacao; aberto: boolean };

type PaineisProps = {
    painel: Painel | null;
    /** As que tiveram Exportar aberto. O painel de cada uma fica montado: é ele que espera e baixa o ZIP pedido. */
    exportacoes: number[];
    aoFechar: () => void;
    aoExcluir: (id: number) => Promise<unknown>;
};

/** Os painéis e o diálogo da lista. Ficam fora das linhas porque a linha excluída some antes de o diálogo fechar. */
export function Paineis({ painel, exportacoes, aoFechar, aoExcluir }: PaineisProps) {
    const aberto = (acao: Acao) => !!painel?.aberto && painel.acao === acao;
    return (
        <>
            {exportacoes.map((id) => (
                <PainelExportar key={id} jobId={id} aberto={aberto("exportar") && painel?.job.id === id} aoFechar={aoFechar} />
            ))}
            {painel && (
                <>
                    <PainelRodada jobId={painel.job.id} aberto={aberto("rodada")} aoFechar={aoFechar} />
                    <ExcluirConciliacao
                        id={painel.job.id}
                        titulo={tituloDe(painel.job)}
                        aberto={aberto("excluir")}
                        aoFechar={aoFechar}
                        aoExcluir={() => aoExcluir(painel.job.id)}
                    />
                </>
            )}
        </>
    );
}
