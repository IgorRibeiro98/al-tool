import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { RazoneteCabecalho } from "@/components/razonete/Razonete";
import { basesQueryKey } from "@/hooks/useBases";
import { mensagemDoErro } from "@/hooks/useNotas";
import { LADOS, lendo, linhasDaBase, type Lado } from "@/lib/bases";
import { naoCriou, novoIdentificador } from "@/lib/envio";
import { createConciliacao, type FaltaDeColuna, type PedidoDeConciliacao } from "@/services/conciliacaoService";
import { AvisosDaNova } from "./AvisosDaNova";
import { basesDoLado, emOrdemDeEnvio, podeUsar } from "./basesDaNova";
import { ativas, escolhaInicial, sugestaoDeNome, usaLado, vigente, type Escolha, type Partida } from "./escolhaInicial";
import { ficouDeFora } from "./ficouDeFora";
import { aindaFaltam, comAsRegras, type Falta } from "./faltas";
import { paraGuardar, type Guardada } from "./guardada";
import { LadoDaNova } from "./LadoDaNova";
import { NomeDaNova } from "./NomeDaNova";
import { RegrasDaNova } from "./RegrasDaNova";
import { RodapeDaNova, type Recusa } from "./RodapeDaNova";
import { DO_LADO, motivoDoLado, oQueVaiAcontecer, PASSOS, problemasDe } from "./textosDaNova";
import { CHAVES_DAS_REGRAS } from "./useNova";

const COLUNAS = "minmax(0,1fr) minmax(320px,1.15fr) minmax(0,1fr)";

/** Uma regra ou uma base não é mais a que a tela mostrou, e por isso o app recusou. */
const telaAtrasada = (erro: unknown) => (erro as { response?: { data?: { codigo?: string } } }).response?.data?.codigo === "TELA_ATRASADA";

/** Os campos das regras que o app compara com o que a tela mostrou (`tela_atrasada.py`). Outros, como `usos`, mudam sozinhos. */
const COMPARADOS = [
    "chaves_contabil",
    "chaves_fiscal",
    "coluna_conciliacao_contabil",
    "coluna_conciliacao_fiscal",
    "inverter_sinal_fiscal",
    "limite_diferenca_imaterial",
    "coluna_a",
    "coluna_b",
    "coluna_soma",
    "coluna_indicador",
    "valor_cancelado",
    "valor_nao_cancelado",
    "mapeamentos",
];

/** Com isto diferente, o mesmo pedido é outro: repetir o de antes traria a conciliação feita com os dados antigos. */
const oQueMudaOResultado = ({ regras, bases }: NonNullable<PedidoDeConciliacao["mostrado"]>) => [
    Object.values(regras).map((r) => {
        const regra = (r ?? {}) as Record<string, unknown> & { keys?: { key_identifier: string }[] };
        return [...COMPARADOS.map((campo) => regra[campo]), regra.keys?.map((k) => k.key_identifier)];
    }),
    bases.map((b) => [b.id, b.periodo, b.leituras]),
];

/** Lado vazio fica vazio, e não ausente: ausente, voltariam as bases da conciliação repetida. */
function comAsBases(busca: string, escolha: Record<Lado, number[]>): string {
    const url = new URLSearchParams(busca);
    for (const lado of LADOS) {
        url.delete(lado);
        (escolha[lado].length > 0 ? escolha[lado] : [""]).forEach((i) => url.append(lado, String(i)));
    }
    return url.toString();
}

type FormularioDaNovaProps = Omit<Partida, "url" | "guardada"> & {
    /** A conciliação que o endereço manda repetir não existe mais. */
    semDe: boolean;
};

export function FormularioDaNova({ bases, regras, ultima, de, semDe }: FormularioDaNovaProps) {
    const [url] = useSearchParams();
    const { state } = useLocation() as { state: { nova?: Guardada } | null };
    const navegar = useNavigate();
    const cache = useQueryClient();
    const id = useId();

    // As escolhas são da pessoa a partir daqui: bases e regras que mudam no meio do caminho não as refazem.
    const [inicial] = useState(() => {
        const partida = { url, bases, regras, ultima, de, guardada: state?.nova };
        const sumiu = semDe ? [{ frase: "A conciliação que você quis repetir não existe mais", nomes: [] }] : [];
        const fora = [...sumiu, ...ficouDeFora(partida)];
        return { busca: url.toString(), escolha: escolhaInicial(partida), fora };
    });
    const [escolhida, setEscolhida] = useState(inicial.escolha);
    const [escrito, setEscrito] = useState<string | null>(inicial.escolha.nome || null);
    const [faltas, setFaltas] = useState<Falta[]>([]);
    const [recusa, setRecusa] = useState<Recusa | null>(null);
    const [tentou, setTentou] = useState(false);

    const escolha = vigente(escolhida, regras);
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
        const nova = { ...escolhida, ...campos };
        setEscolhida(nova);
        setFaltas((antes) => aindaFaltam(antes, nova));
        setRecusa(null);
    };

    // Sair para corrigir uma regra e voltar não pode perder nada: as bases ficam no endereço, e o resto, na entrada
    // do histórico. Em texto, para o efeito só agir quando algo muda de verdade.
    const mexeuNasBases = LADOS.some((lado) => escolhida[lado] !== inicial.escolha[lado]);
    const busca = mexeuNasBases ? comAsBases(inicial.busca, escolhida) : inicial.busca;
    const guardada = JSON.stringify(paraGuardar({ ...escolhida, nome: escrito ?? "" }, regras, marcadas));
    useEffect(() => {
        navegar({ search: busca }, { replace: true, state: { nova: JSON.parse(guardada) } });
    }, [busca, guardada, navegar]);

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
        mutationFn: async (pedido: PedidoDeConciliacao) => {
            try {
                return await createConciliacao(pedido);
            } catch (erro) {
                // Quando o motivo aparece, a tela já mostra as regras e as bases como estão agora.
                if (telaAtrasada(erro)) await Promise.all([basesQueryKey, ...CHAVES_DAS_REGRAS.map((c) => [c])].map((queryKey) => cache.invalidateQueries({ queryKey })));
                throw erro;
            }
        },
        onSuccess: () => {
            // As bases também: a conciliação pode criar colunas nelas, e é a lista que diz que há uma em curso.
            for (const queryKey of [["conciliacoes"], basesQueryKey]) void cache.invalidateQueries({ queryKey });
        },
    });
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const enviando = useRef(false);
    /** O identificador de cada pedido já feito nesta tela, com o que ela mostrava. */
    const envios = useRef(new Map<string, string>());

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
        const enviadas = (lado: Lado) => (usaLado(etapas, lado) ? emOrdemDeEnvio(marcadas[lado]).map((b) => b.id) : []);
        const pedido: PedidoDeConciliacao = {
            nome: escrito?.trim() || sugerido,
            etapas,
            configConciliacaoId: daEtapa("conciliacao"),
            configEstornoId: daEtapa("estorno"),
            configCancelamentoId: daEtapa("cancelamento"),
            configMapeamentoId: etapas.includes("conciliacao") ? (escolha.mapeamento ?? null) : null,
            basesContabeis: enviadas("a"),
            basesFiscais: enviadas("b"),
        };
        const usadas = [...etapas, ...(pedido.configMapeamentoId ? (["mapeamento"] as const) : [])];
        const mostrado = {
            regras: Object.fromEntries(usadas.map((tipo) => [tipo, regras[tipo].find((r) => r.id === escolha[tipo])])),
            bases: LADOS.filter((l) => usaLado(etapas, l))
                .flatMap((l) => marcadas[l])
                .map((b) => ({ id: b.id, nome: b.nome, periodo: b.periodo, leituras: lendo(b) ? undefined : b.leituras })),
        };
        const texto = JSON.stringify([pedido, oQueMudaOResultado(mostrado)]);
        const identificador = envios.current.get(texto) ?? novoIdentificador();
        envios.current.set(texto, identificador);
        envio.mutate(
            { ...pedido, mostrado, identificador },
            {
                onSuccess: () => navegar("/"),
                onError: (erro) => {
                    enviando.current = false;
                    const ausentes = (erro as { response?: { data?: { faltas?: FaltaDeColuna[] } } }).response?.data?.faltas;
                    if (ausentes?.length) {
                        setFaltas(comAsRegras(ausentes, escolha));
                        setRecusados((n) => n + 1);
                        return;
                    }
                    const semResposta = !(erro as { response?: unknown }).response;
                    setRecusa({
                        incerto: !naoCriou(erro),
                        motivo: mensagemDoErro(erro) ?? (semResposta ? "O app não respondeu." : "O app encontrou um erro que não soube explicar."),
                    });
                },
            },
        );
    };

    const lado = (qual: Lado) => (
        <LadoDaNova
            lado={qual}
            titulo={`${id}-${qual}`}
            bases={basesDoLado(bases, qual)}
            marcadas={marcadas[qual]}
            aoMarcar={(i, sim) => mudar({ [qual]: sim ? [...escolhida[qual], i] : escolhida[qual].filter((outra) => outra !== i) })}
            semUso={motivoDoLado(etapas, qual)}
            problema={visiveis[qual]}
            faltas={faltas.filter((f) => f.lado === qual)}
        />
    );

    return (
        <form ref={formulario} noValidate onSubmit={conciliar} className="flex min-h-0 flex-1 flex-col">
            {inicial.fora.length > 0 && <AvisosDaNova avisos={inicial.fora} />}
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
