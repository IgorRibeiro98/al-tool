import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useId, useLayoutEffect, useState } from "react";
import { PainelLateral } from "@/components/razonete/PainelLateral";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { basesQueryKey, useBasesQuery } from "@/hooks/useBases";
import { naoExiste } from "@/hooks/useNotas";
import { BASE_DO_LADO, ladoDaBase } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { patchBase } from "@/services/baseService";
import { esquecerConferencias } from "../conciliacoes/useNomes";
import { basesDeFormato, COPIA_NO_PAINEL, esquecerCopias, porQueNaoTrocou, quantasMudaram, usarFormatoDe } from "./formato";
import { atualizarBase } from "./usePlanilha";

const NENHUMA = "nenhuma";
type Fim = { texto: string; falhou?: boolean };

/** Copia de outra base as marcas de dinheiro, e guarda de qual foi. */
export function PainelFormato({ base, aberto, aoFechar }: { base: Base; aberto: boolean; aoFechar: () => void }) {
    const cache = useQueryClient();
    const { data: bases = [] } = useBasesQuery();
    const servem = basesDeFormato(bases, base);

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

    // Um pedido no cache, para Conciliar esperar por ele também em outra tela.
    const { mutateAsync: copiarDe } = useMutation({
        mutationKey: [...basesQueryKey, base.id, COPIA_NO_PAINEL],
        mutationFn: (referencia: number) => usarFormatoDe(base.id, referencia),
    });

    const usar = async () => {
        if (travado) return;
        setOcupado(true);
        setFim(null);
        const referencia = marcada === NENHUMA ? null : Number(marcada);
        try {
            if (referencia === null) {
                await patchBase(base.id, { reference_base_id: null });
                setFim({ texto: "Esta base não usa mais o formato de outra." });
            } else setFim({ texto: quantasMudaram(await copiarDe(referencia)) });
            esquecerCopias(cache, base.id);
        } catch (erro) {
            const sumiu = naoExiste(erro);
            if (sumiu) setEscolha(undefined);
            setFim({ texto: sumiu ? "A base escolhida não existe mais." : porQueNaoTrocou(erro), falhou: true });
        }
        esquecerConferencias(cache);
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
                <p className="mb-3 leading-5">
                    As colunas que são dinheiro lá passam a ser dinheiro aqui, pelo nome. A coluna sem título só entra se as duas planilhas têm
                    exatamente os mesmos títulos. Se um nome se repete e não dá para saber qual é qual, nenhuma delas muda.
                </p>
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
                    {servem.map(({ id, nome, detalhe }) => (
                        <Escolha key={id} valor={String(id)} nome={nome} detalhe={detalhe} marcada={marcada === String(id)} />
                    ))}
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
