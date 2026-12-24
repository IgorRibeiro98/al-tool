import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useId, useLayoutEffect, useState } from "react";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useBasesQuery } from "@/hooks/useBases";
import { explicarFalha, naoExiste } from "@/hooks/useNotas";
import { BASE_DO_LADO, ladoDaBase, nomeDaBase, periodoDaBase, porNome } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { patchBase, reuseMonetaryFlags } from "@/services/baseService";
import { importacaoDasRepetidas } from "./nomes";
import { atualizarBase } from "./usePlanilha";

const NENHUMA = "nenhuma";
type Fim = { texto: string; falhou?: boolean };

const quantasMudaram = (n: number) =>
    n === 0 ? "Nenhuma coluna mudou." : n === 1 ? "1 coluna passou a ser dinheiro." : `${n} colunas passaram a ser dinheiro.`;

/** Copia de outra base as marcas de dinheiro, e guarda de qual foi. */
export function PainelFormato({ base, aberto, aoFechar }: { base: Base; aberto: boolean; aoFechar: () => void }) {
    const cache = useQueryClient();
    const { data: bases = [] } = useBasesQuery();
    const servem = bases
        .filter((b) => b.id !== base.id && b.tipo === base.tipo && b.tabela_sqlite && (!base.subtype || b.subtype === base.subtype))
        .sort((x, y) => (y.periodoChave ?? "").localeCompare(x.periodoChave ?? "") || porNome(x, y));
    const importadas = importacaoDasRepetidas(servem);

    const [escolha, setEscolha] = useState<string>();
    const [ocupado, setOcupado] = useState(false);
    const [fim, setFim] = useState<Fim | null>(null);
    // Ao abrir, e não ao fechar: enquanto sai, o painel ainda mostra como ficou.
    useLayoutEffect(() => {
        if (!aberto) return;
        setEscolha(undefined);
        setFim(null);
    }, [aberto]);
    const marcada = escolha ?? (servem.some((b) => b.id === base.reference_base_id) ? String(base.reference_base_id) : "");

    // Com clique duplo, a segunda resposta diria que nada mudou.
    const travado = ocupado || (!!fim && !fim.falhou);

    const usar = async () => {
        if (travado) return;
        setOcupado(true);
        setFim(null);
        const referencia = marcada === NENHUMA ? null : Number(marcada);
        let oQue = "Não foi possível trocar o formato";
        try {
            await patchBase(base.id, { reference_base_id: referencia });
            if (referencia === null) setFim({ texto: "Esta base não usa mais o formato de outra." });
            else {
                oQue = "A base de referência foi trocada, mas as marcas de dinheiro não passaram";
                // Sem `override`, o servidor só conta as colunas que mudaram de verdade.
                const { data } = await reuseMonetaryFlags(referencia, { targetBaseIds: [base.id], matchBy: "excel_name" });
                setFim({ texto: quantasMudaram(data.details?.[0]?.updated ?? 0) });
            }
        } catch (erro) {
            const sumiu = naoExiste(erro);
            if (sumiu) setEscolha(undefined);
            setFim({ texto: sumiu ? "A base escolhida não existe mais." : explicarFalha(oQue, erro), falhou: true });
        }
        await atualizarBase(cache, base.id);
        setOcupado(false);
    };

    const temEscolha = servem.length > 0 || !!base.reference_base_id;
    return (
        <PainelLateral
            titulo="Usar formato de outra base"
            aberto={aberto}
            aoFechar={aoFechar}
            rodape={
                temEscolha && (
                    <Button className="h-9 px-3 aria-disabled:opacity-50" disabled={!marcada} aria-disabled={travado || undefined} onClick={() => void usar()}>
                        {ocupado && <Loader2 aria-hidden="true" className="animate-spin" />}
                        {marcada === NENHUMA ? "Deixar de usar" : "Usar formato"}
                    </Button>
                )
            }
        >
            {servem.length > 0 ? (
                <p className="mb-3 leading-5">As colunas de mesmo nome que são dinheiro lá passam a ser dinheiro aqui.</p>
            ) : (
                <p className="mb-3 leading-5">
                    Nenhuma outra {BASE_DO_LADO[ladoDaBase(base)]}
                    {base.subtype && ` do subtipo ${base.subtype}`} foi lida.
                </p>
            )}
            {temEscolha && (
                <RadioGroup
                    aria-label="Base"
                    value={marcada}
                    onValueChange={(qual) => {
                        setEscolha(qual);
                        setFim(null);
                    }}
                    disabled={ocupado}
                    className="gap-0.5"
                >
                    {servem.map((b) => {
                        const importada = importadas.get(b.id);
                        const detalhe = [periodoDaBase(b) ?? "Sem período", importada && `importada em ${importada}`].filter(Boolean).join(", ");
                        return <Escolha key={b.id} valor={String(b.id)} nome={nomeDaBase(b)} detalhe={detalhe} marcada={marcada === String(b.id)} />;
                    })}
                    {base.reference_base_id && (
                        <Escolha
                            valor={NENHUMA}
                            nome="Nenhuma base"
                            detalhe="As marcas de dinheiro ficam como estão."
                            marcada={marcada === NENHUMA}
                        />
                    )}
                </RadioGroup>
            )}
            <div role="status">{fim && !fim.falhou && <p className="mt-3 font-semibold leading-5">{fim.texto}</p>}</div>
            {fim?.falhou && (
                <p role="alert" className="mt-3 font-semibold leading-5 [overflow-wrap:anywhere]">
                    {fim.texto}
                </p>
            )}
        </PainelLateral>
    );
}

function Escolha({ valor, nome, detalhe, marcada }: { valor: string; nome: string; detalhe: string; marcada: boolean }) {
    const id = useId();
    return (
        <label className={cn("flex gap-2.5 rounded-md p-2.5 leading-5", marcada ? "bg-primary/[.13]" : "hover:bg-muted")}>
            {/* O verde do contorno padrão some sobre o verde da escolhida. */}
            <RadioGroupItem value={valor} aria-label={nome} aria-describedby={id} className="mt-0.5 shrink-0 border-linha text-foreground" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="block font-semibold">{nome}</span>
                <span id={id} className="block text-[13px]">
                    {detalhe}
                </span>
            </span>
        </label>
    );
}
