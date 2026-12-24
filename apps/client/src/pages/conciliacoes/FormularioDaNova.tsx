import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { RazoneteCabecalho } from "@/components/razonete/Razonete";
import { mensagemDoErro } from "@/hooks/useNotas";
import { createConciliacao, type FaltaDeColuna, type PedidoDeConciliacao } from "@/services/conciliacaoService";
import { LADOS, type Lado } from "../resultado/filtros";
import { basesDoLado, linhasDaBase, podeUsar } from "./basesDaNova";
import { ativas, escolhaInicial, ficouDeFora, sugestaoDeNome, usaLado, type Escolha, type Partida } from "./escolhaInicial";
import { aindaFalta, situarFaltas, type Falta } from "./faltas";
import { LadoDaNova } from "./LadoDaNova";
import { NomeDaNova } from "./NomeDaNova";
import { RegrasDaNova } from "./RegrasDaNova";
import { RodapeDaNova } from "./RodapeDaNova";
import { DO_LADO, motivoDoLado, oQueVaiAcontecer, PASSOS, problemasDe } from "./textosDaNova";

const COLUNAS = "minmax(0,1fr) minmax(320px,1.15fr) minmax(0,1fr)";

type FormularioDaNovaProps = Omit<Partida, "url"> & {
    /** A conciliação que o endereço manda repetir não existe mais. */
    semDe: boolean;
};

export function FormularioDaNova({ bases, regras, ultima, de, semDe }: FormularioDaNovaProps) {
    const [url, setUrl] = useSearchParams();
    const navegar = useNavigate();
    const cache = useQueryClient();
    const id = useId();

    // As escolhas são da pessoa a partir daqui: bases e regras que mudam no meio do caminho não as refazem.
    const [escolha, setEscolha] = useState(() => escolhaInicial({ url, bases, regras, ultima, de }));
    const [fora] = useState(() => {
        if (semDe) return ["A conciliação que você quis repetir não existe mais."];
        return de ? ficouDeFora({ url, bases, regras, ultima, de }) : [];
    });
    const [escrito, setEscrito] = useState<string | null>(escolha.nome || null);
    const [faltas, setFaltas] = useState<Falta[]>([]);
    const [recusa, setRecusa] = useState<string | null>(null);
    const [tentou, setTentou] = useState(false);

    const { etapas } = escolha;
    // Uma base marcada pode ter sido excluída, ou a leitura dela ter falhado, com a tela aberta.
    const doLado = (lado: Lado) => escolha[lado].flatMap((i) => bases.find((b) => b.id === i && podeUsar(b)) ?? []);
    const marcadas = { a: doLado("a"), b: doLado("b") };
    const sugerido = sugestaoDeNome(etapas, marcadas);
    const temRegra = PASSOS.some((p) => ativas(regras, p.id).length > 0);
    const problemas = problemasDe(escolha, marcadas, temRegra);
    const visiveis = tentou ? problemas : {};
    const linhas = (lado: Lado) => {
        const cada = marcadas[lado].map(linhasDaBase);
        return cada.includes(null) ? null : cada.reduce<number>((soma, n) => soma + n!, 0);
    };

    const mudar = (campos: Partial<Escolha>) => {
        const nova = { ...escolha, ...campos };
        setEscolha(nova);
        setFaltas((antes) => antes.filter((f) => aindaFalta(f, escolha, nova)));
        setRecusa(null);
        if (!campos.a && !campos.b) return;
        // No endereço, para que ir criar uma regra e voltar não perca o que foi marcado.
        setUrl(
            (atual) => {
                const novo = new URLSearchParams(atual);
                for (const lado of LADOS) {
                    novo.delete(lado);
                    nova[lado].forEach((i) => novo.append(lado, String(i)));
                    // Vazio, e não ausente: ausente, voltariam as da conciliação repetida.
                    if (nova[lado].length === 0) novo.set(lado, "");
                }
                return novo;
            },
            { replace: true },
        );
    };

    // Depois de um clique que não passou, o foco vai para o primeiro problema, quando ele já está na tela.
    const formulario = useRef<HTMLFormElement>(null);
    const [recusados, setRecusados] = useState(0);
    useEffect(() => {
        if (recusados === 0) return;
        const problema = formulario.current?.querySelector("[data-problema]");
        const alvo =
            problema?.querySelector<HTMLElement>(":is([role=checkbox], [role=combobox]):not(:disabled)") ??
            problema?.querySelector<HTMLElement>("button:not(:disabled), a[href]");
        alvo?.focus();
    }, [recusados]);

    const envio = useMutation({
        mutationFn: (pedido: PedidoDeConciliacao) => createConciliacao(pedido),
        onSuccess: () => void cache.invalidateQueries({ queryKey: ["conciliacoes"] }),
    });
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const enviando = useRef(false);

    const conciliar = (e: FormEvent) => {
        e.preventDefault();
        if (enviando.current) return;
        setRecusa(null);
        if (Object.keys(problemas).length > 0) {
            setTentou(true);
            setRecusados((n) => n + 1);
            return;
        }
        enviando.current = true;
        setTentou(false);
        setFaltas([]);
        const daEtapa = (etapa: EtapaConciliacao) => (etapas.includes(etapa) ? (escolha[etapa] ?? null) : null);
        const enviadas = (lado: Lado) => (usaLado(etapas, lado) ? marcadas[lado].map((b) => b.id) : []);
        envio.mutate(
            {
                nome: escrito?.trim() || sugerido,
                etapas,
                configConciliacaoId: daEtapa("conciliacao"),
                configEstornoId: daEtapa("estorno"),
                configCancelamentoId: daEtapa("cancelamento"),
                configMapeamentoId: etapas.includes("conciliacao") ? (escolha.mapeamento ?? null) : null,
                basesContabeis: enviadas("a"),
                basesFiscais: enviadas("b"),
            },
            {
                onSuccess: () => navegar("/"),
                onError: (erro) => {
                    enviando.current = false;
                    const ausentes = (erro as { response?: { data?: { faltas?: FaltaDeColuna[] } } }).response?.data?.faltas;
                    if (ausentes?.length) {
                        setFaltas(situarFaltas(ausentes, escolha, bases));
                        setRecusados((n) => n + 1);
                        return;
                    }
                    setRecusa(mensagemDoErro(erro) ?? "O app não respondeu. Veja se ele ainda está aberto e tente de novo.");
                },
            },
        );
    };

    const lado = (qual: Lado) => (
        <LadoDaNova
            lado={qual}
            titulo={`${id}-${qual}`}
            bases={basesDoLado(bases, qual)}
            marcadas={marcadas[qual].map((b) => b.id)}
            aoMarcar={(i, sim) => mudar({ [qual]: sim ? [...escolha[qual], i] : escolha[qual].filter((outra) => outra !== i) })}
            semUso={motivoDoLado(etapas, qual)}
            problema={visiveis[qual]}
            faltas={faltas.filter((f) => f.lado === qual)}
        />
    );

    return (
        <form ref={formulario} noValidate onSubmit={conciliar} className="flex min-h-0 flex-1 flex-col">
            {fora.length > 0 && (
                <ul className="mx-5 mb-3 shrink-0 space-y-1 text-sm leading-5">
                    {fora.map((frase) => (
                        <li key={frase} className="flex gap-2">
                            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-marca-aviso" />
                            <span className="min-w-0 [overflow-wrap:anywhere]">{frase}</span>
                        </li>
                    ))}
                </ul>
            )}
            <RazoneteCabecalho
                semTabela
                className="mx-5 shrink-0"
                colunas={COLUNAS}
                esquerda={<h2 id={`${id}-a`} className="titulo">{DO_LADO.a.titulo}</h2>}
                centro={<h2 id={`${id}-regras`} className="titulo text-[17px] text-foreground">Regras</h2>}
                direita={<h2 id={`${id}-b`} className="titulo text-right">{DO_LADO.b.titulo}</h2>}
            />
            <div className="mx-5 grid min-h-0 flex-1" style={{ gridTemplateColumns: COLUNAS, gridTemplateRows: "minmax(0,1fr)" }}>
                {lado("a")}
                <div
                    role="group"
                    aria-labelledby={`${id}-regras`}
                    className="relative min-h-0 min-w-0 space-y-3 overflow-y-auto border-x-2 border-foreground bg-card px-4 py-3 text-sm"
                >
                    <NomeDaNova escrito={escrito} sugerido={sugerido} aoEscrever={setEscrito} />
                    <RegrasDaNova regras={regras} escolha={escolha} aoMudar={mudar} problemas={visiveis} />
                </div>
                {lado("b")}
            </div>
            <RodapeDaNova
                frase={oQueVaiAcontecer(etapas, { a: linhas("a"), b: linhas("b") }, problemas)}
                recusa={recusa}
                enviando={envio.isPending || envio.isSuccess}
            />
        </form>
    );
}
