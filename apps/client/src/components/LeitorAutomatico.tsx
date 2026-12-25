import { useEffect, useState } from "react";
import { useMatch } from "react-router-dom";
import { toast } from "sonner";
import { useBasesQuery } from "@/hooks/useBases";
import { useBasesQueMudaram } from "@/hooks/useBasesQueMudaram";
import { useFimDasLeituras, type Fim } from "@/hooks/useFimDasLeituras";
import { useLerAsQueChegam } from "@/hooks/useLerAsQueChegam";
import { podeMudar, rotuloDaBase } from "@/lib/bases";
import { inteiro } from "@/lib/formato";

const INTERVALO_MS = 2000;

const quaisLidos = (lidas: Base[]) => (lidas.length === 1 ? `Arquivo lido: ${rotuloDaBase(lidas[0])}` : `${inteiro(lidas.length)} arquivos lidos`);
const qualFalhou = (base: Base) => `Não foi possível ler ${rotuloDaBase(base)}`;
const motivoDe = (base: Base) => base.ingest_job?.erro || undefined;

const emVozAlta = ({ lidas, falhas }: Fim) =>
    [...falhas.map((b) => [qualFalhou(b), motivoDe(b)?.trim()].filter(Boolean).join(": ")), ...(lidas.length > 0 ? [quaisLidos(lidas)] : [])]
        .map((frase) => (/[.!?]$/.test(frase) ? frase : `${frase}.`)) // o motivo pode já vir com ponto
        .join(" ");

function avisoRapido({ lidas, falhas }: Fim) {
    for (const base of falhas) {
        // O motivo pode aparecer cortado aqui; inteiro, está na linha dela, em Bases.
        toast.error(qualFalhou(base), { description: motivoDe(base), classNames: { description: "line-clamp-4" } });
    }
    if (lidas.length > 0) toast.success(quaisLidos(lidas));
}

/**
 * Lê os arquivos que chegam e acompanha as leituras, com qualquer tela aberta. É o único que pergunta pelas bases de
 * tempos em tempos, enquanto algo as lê, as concilia ou escreve nelas: as telas usam o mesmo cache. Não mostra nada; em
 * Bases, conta o que terminou a quem ouve a tela.
 */
export function LeitorAutomatico() {
    const emBases = !!useMatch("/bases");
    /** Na tela de uma base, quem diz o que houve com ela é a tela. */
    const naTela = Number(useMatch("/bases/:id")?.params.id);
    const { data: bases } = useBasesQuery({ refetchInterval: ({ state }) => (state.data?.some(podeMudar) ? INTERVALO_MS : false) });
    const [anuncio, setAnuncio] = useState({ vez: 0, texto: "" });

    // Quem volta para Bases não ouve de novo o que já foi dito.
    useEffect(() => {
        if (!emBases) setAnuncio(({ vez }) => ({ vez, texto: "" }));
    }, [emBases]);

    useBasesQueMudaram(bases);
    useLerAsQueChegam(bases);
    useFimDasLeituras(bases, (fim) => {
        if (emBases) setAnuncio(({ vez }) => ({ vez: vez + 1, texto: emVozAlta(fim) }));
        else avisoRapido({ lidas: fim.lidas.filter((b) => b.id !== naTela), falhas: fim.falhas.filter((b) => b.id !== naTela) });
    });

    if (!emBases) return null;
    return (
        <p role="status" aria-live="polite" className="sr-only">
            {/* A `key` troca o elemento: duas frases iguais seguidas também são uma mudança, e as duas são lidas. */}
            <span key={anuncio.vez}>{anuncio.texto}</span>
        </p>
    );
}
