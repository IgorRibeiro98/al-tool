import type { AtribuicaoRun } from "@/services/atribuicaoService";

type Situacao = { id: string; nome: string; status?: AtribuicaoRun["status"]; nenhuma: string };

/** Os filtros. `id` é o que vai no endereço. */
export const SITUACOES: Situacao[] = [
    { id: "todas", nome: "Todas", nenhuma: "Nenhuma atribuição." },
    { id: "por-iniciar", nome: "Por iniciar", status: "CREATED", nenhuma: "Nenhuma atribuição por iniciar." },
    { id: "na-fila", nome: "Na fila", status: "PENDING", nenhuma: "Nenhuma atribuição na fila." },
    { id: "rodando", nome: "Rodando", status: "RUNNING", nenhuma: "Nenhuma atribuição rodando." },
    { id: "prontas", nome: "Prontas", status: "DONE", nenhuma: "Nenhuma atribuição pronta." },
    { id: "falharam", nome: "Falharam", status: "FAILED", nenhuma: "Nenhuma atribuição falhou." },
];
export const [TODAS] = SITUACOES;
