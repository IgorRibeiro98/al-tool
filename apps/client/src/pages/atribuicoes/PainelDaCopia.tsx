import { Fatos, type Fato } from "@/components/razonete/Fatos";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { BASE_DO_LADO, ladoDaBase, quantasLinhas, rotuloDaBase } from "@/lib/bases";
import { dataEHora } from "@/lib/formato";
import type { AtribuicaoRun, BaseDaAtribuicao } from "@/services/atribuicaoService";
import { NOMES_DOS_LADOS } from "../resultado/filtros";
import { nomeDaChave, tituloDe } from "./textos";

const daBase = (base?: BaseDaAtribuicao | null) => {
    if (!base) return ["Base excluída"];
    const dela = [rotuloDaBase(base), base.linhas != null && quantasLinhas(base.linhas)].filter(Boolean).join(", ");
    return [`${NOMES_DOS_LADOS[ladoDaBase(base)]}: ${dela}`, ...(base.excluida ? ["Base excluída"] : [])];
};

const fatosDe = (run: AtribuicaoRun): Fato[] => [
    { nome: "Nome", ditos: run.nome && run.nome !== tituloDe(run) ? [run.nome] : [] },
    { nome: "Colunas copiadas", ditos: run.colunas.map((c) => c.titulo) },
    { nome: "Origem", ditos: daBase(run.base_origem) },
    { nome: "Destino", ditos: daBase(run.base_destino) },
    { nome: "Chaves", ditos: (run.keys ?? []).map((k, i) => (k.nome ? `${i + 1}ª ${k.nome}` : nomeDaChave(k, i))) },
    { nome: "Se a célula já tem valor", ditos: [run.mode_write === "OVERWRITE" ? "Trocar pelo da origem" : "Manter o que está lá"] },
    {
        nome: "Onde grava",
        ditos: [run.update_original_base ? `Na ${run.base_destino ? BASE_DO_LADO[ladoDaBase(run.base_destino)] : "base de destino"} e no resultado` : "Só no resultado"],
    },
    { nome: "Criada", ditos: [dataEHora(run.created_at)].filter(Boolean) },
];

/** O que a cópia usou. */
export function PainelDaCopia({ run, aberto, aoFechar }: { run: AtribuicaoRun; aberto: boolean; aoFechar: () => void }) {
    return (
        <PainelLateral titulo="Detalhes da cópia" aberto={aberto} aoFechar={aoFechar}>
            <Fatos fatos={fatosDe(run)} />
        </PainelLateral>
    );
}
