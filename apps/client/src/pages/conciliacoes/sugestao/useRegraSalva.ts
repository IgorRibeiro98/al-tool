import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { ETAPAS } from "@/lib/etapas";
import { oTipo } from "../../regras/tipos";
import { useReler } from "../../regras/useRegras";
import type { Escolha } from "../escolhaInicial";
import type { RegraParaUsar } from "./PainelDaSugestao";

type RegraSalvaOpcoes = {
    /** A que está na tela. */
    escolha: Escolha;
    mudar: (campos: Partial<Escolha>) => void;
    /** O resto do que muda na tela com a regra nova. `decidiu`: a proposta trazia a etapa. */
    aoEscolher: (salva: RegraParaUsar, decidiu: (etapa: EtapaConciliacao) => boolean) => void;
};

/** Deixa escolhida a regra que o painel salvou. A promessa rejeita se a tela não puder usá-la. */
export function useRegraSalva({ escolha, mudar, aoEscolher }: RegraSalvaOpcoes) {
    const cache = useQueryClient();
    const reler = useReler();
    const etapas = ETAPAS.map((e) => e.id);
    // O painel chama a de quando a pessoa clicou, e a tela pode ter mudado até a resposta chegar.
    const escolher = useRef<(salva: RegraParaUsar) => void>(() => {});
    useEffect(() => {
        escolher.current = (salva) => {
            const decidiu = (etapa: EtapaConciliacao) => salva[etapa] !== undefined;
            mudar({
                // Da desmarcada, a regra de antes fica no campo.
                ...Object.fromEntries(etapas.filter(decidiu).map((etapa) => [etapa, salva[etapa] ?? escolha[etapa]])),
                etapas: etapas.filter((etapa) => (decidiu(etapa) ? salva[etapa] != null : escolha.etapas.includes(etapa))),
            });
            aoEscolher(salva, decidiu);
        };
    });
    return async (salva: RegraParaUsar) => {
        // `vigente` descarta a que não está na lista.
        const valem = await Promise.all(
            etapas.map(async (etapa) => {
                const lista = await reler(oTipo(etapa));
                return salva[etapa] == null || lista.some((r) => r.id === salva[etapa] && (r.ativa == null || !!r.ativa));
            }),
        );
        void cache.invalidateQueries({ queryKey: [oTipo("chaves").chave] });
        if (valem.includes(false)) throw new Error("a regra salva não está entre as ativas");
        escolher.current(salva);
    };
}
