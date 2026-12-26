import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { RazoneteCabecalho } from "@/components/razonete/Razonete";
import { basesQueryKey } from "@/hooks/useBases";
import { mensagemDoErro } from "@/hooks/useNotas";
import { LADOS, lendo, linhasDaBase, type Lado } from "@/lib/bases";
import { ETAPAS } from "@/lib/etapas";
import { naoCriou, novoIdentificador } from "@/lib/envio";
import { createConciliacao, type FaltaDeColuna, type PedidoDeConciliacao } from "@/services/conciliacaoService";
import type { NomeConfirmado, QueServem } from "@/services/nomesService";
import { COPIAS_DE_FORMATO } from "../bases/formato";
import { oTipo } from "../regras/tipos";
import { useReler } from "../regras/useRegras";
import { AvisosDaNova } from "./AvisosDaNova";
import { basesDoLado, podeUsar } from "./basesDaNova";
import {
    ativas,
    escolhaInicial,
    queSeguem,
    seguirAsBases,
    semDono,
    sugestaoDeNome,
    tocadasAoAbrir,
    usaLado,
    vigente,
    type Enviadas,
    type Escolha,
    type Partida,
} from "./escolhaInicial";
import { ficouDeFora } from "./ficouDeFora";
import { aindaFaltam, comAsRegras, dasRegras, type Falta } from "./faltas";
import { GravandoNomesProvider } from "./gravandoNomes";
import { paraGuardar, type Guardada } from "./guardada";
import { LadoDaNova } from "./LadoDaNova";
import { NomeDaNova } from "./NomeDaNova";
import { agrupar, jaValem, naLinha, noPainel, ondeFica, porConferir, type GrupoDeNomes, type NomesEscolhidos, type NomesRecusados } from "./nomes";
import { montarPedido, oQueMudaOResultado } from "./pedido";
import { RegrasDaNova } from "./RegrasDaNova";
import { RodapeDaNova, type Recusa } from "./RodapeDaNova";
import { PainelDaSugestao, type RegraParaUsar } from "./sugestao/PainelDaSugestao";
import { naoEDestasBases } from "./sugestao/proposta";
import { DO_LADO, motivoDoLado, oQueVaiAcontecer, PASSOS, problemasDe } from "./textosDaNova";
import { useNomes, useQueServem } from "./useNomes";
import { recarregarSeAtrasada, telaAtrasada } from "./useNova";

const COLUNAS = "minmax(0,1fr) minmax(320px,1.15fr) minmax(0,1fr)";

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

const motivoDe = (erro: unknown) =>
    mensagemDoErro(erro) ??
    ((erro as { response?: unknown }).response ? "O app encontrou um erro que não soube explicar." : "O app não respondeu.");

export function FormularioDaNova({ ultima, de, semDe, ...daLista }: FormularioDaNovaProps) {
    /** Enquanto se gravam nomes, a tela fica com as bases e as regras de quando começou: a resposta é sobre elas. */
    const [congeladas, setCongeladas] = useState<(Pick<FormularioDaNovaProps, "bases" | "regras"> & { servem?: QueServem; destas: boolean }) | null>(null);
    const gravandoNomes = !!congeladas;
    const { bases, regras } = congeladas ?? daLista;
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
        return { busca: url.toString(), escolha: escolhaInicial(partida), tocadas: tocadasAoAbrir(partida), ultima, fora };
    });
    const [escolhida, setEscolhida] = useState(inicial.escolha);
    /** As etapas cuja regra não segue mais as bases. */
    const [tocadas, setTocadas] = useState(inicial.tocadas);
    /** As regras do último pedido, e as bases dele. Valem enquanto as bases são as mesmas. */
    const [envioFeito, setEnvioFeito] = useState<{ bases: string; regras: Enviadas } | null>(null);
    const [escrito, setEscrito] = useState<string | null>(inicial.escolha.nome || null);
    const [faltas, setFaltas] = useState<Falta[]>([]);
    const [recusa, setRecusa] = useState<Recusa | null>(null);
    const [nomesEscolhidos, setNomesEscolhidos] = useState<NomesEscolhidos>(state?.nova?.nomes ?? {});
    /** As bases que tinham nomes por conferir quando a pessoa clicou em Conciliar. */
    const [cobradas, setCobradas] = useState<number[]>([]);
    const [nomesRecusados, setNomesRecusados] = useState<NomesRecusados | null>(null);
    const [tentou, setTentou] = useState(false);
    /** O painel que monta a regra pelos dados está aberto. */
    const [montando, setMontando] = useState(false);
    /** A regra montada nele, até a pessoa mudar alguma coisa. */
    const [montada, setMontada] = useState<number | null>(null);

    // Uma base marcada pode ter sido excluída, ou a leitura dela ter falhado, com a tela aberta.
    const doLado = (lado: Lado) => escolhida[lado].flatMap((i) => bases.find((b) => b.id === i && podeUsar(b)) ?? []);
    const marcadas = { a: doLado("a"), b: doLado("b") };
    const seguem = queSeguem(escolhida, { regras, tocadas });
    const resposta = useQueServem({ marcadas, regras, ativa: semDono({ regras, tocadas }).length > 0, temBases: seguem.length > 0 });
    const { servem, destas } = congeladas ?? resposta;
    const basesDeAgora = JSON.stringify(LADOS.map((lado) => marcadas[lado].map((b) => b.id)));
    const enviadas = envioFeito?.bases === basesDeAgora ? envioFeito.regras : {};
    // Só ao desenhar: em `escolhida` fica a de antes, para quando nenhuma servir.
    const seguida = seguirAsBases(escolhida, { regras, tocadas, ultima: inicial.ultima, servem, enviadas });
    const escolha = vigente(seguida.escolha, regras);
    const { etapas } = escolha;
    /** A regra de uma etapa marcada ainda pode ser trocada pela resposta. */
    const regraPorVir = !gravandoNomes && resposta.esperando && seguida.porVir.some((etapa) => etapas.includes(etapa));
    const sugerido = sugestaoDeNome(etapas, marcadas);
    const temRegra = PASSOS.some((p) => ativas(regras, p.id).length > 0);
    const problemas = problemasDe(escolha, marcadas, temRegra);
    const visiveis = tentou ? problemas : {};
    const pedido = montarPedido(escolha, marcadas, regras, escrito?.trim() || sugerido);
    const { nomes, deAntes, confirmar } = useNomes(Object.keys(problemas).length > 0 ? null : pedido, regraPorVir);
    /** Da base que está sendo lida, as colunas ainda vão mudar. */
    const comOutroNome = (lado: Lado) => {
        const daTela = nomes?.bases.filter((n) => n.lado === lado && usaLado(etapas, lado) && marcadas[lado].some((b) => b.id === n.baseId && !lendo(b)));
        return agrupar(daTela ?? []);
    };
    const grupos = { a: comOutroNome("a"), b: comOutroNome("b") };
    const comPergunta = (lado: Lado) => grupos[lado].filter((g) => porConferir(g).length > 0);
    const impedimento = (lado: Lado) => nomes?.impedimentos.find((i) => i.lado === lado)?.mensagem;
    // Sem a resposta de agora, não impede: se um nome mudou, o app recusa e diz qual.
    const faltaConferir = !deAntes && LADOS.some((l) => comPergunta(l).length > 0 || impedimento(l));
    /** O que não coube na pergunta de agora, ou é sobre outra versão dela, não pode sumir: vai para o rodapé. */
    const recusaDosNomes = (): { noLugar?: NomesRecusados; noRodape?: Recusa } => {
        if (!nomesRecusados) return {};
        const { erro, confirmadas } = nomesRecusados;
        const incerto = !naoCriou(erro);
        // Não se sabia se tinham sido gravados, e a conferência seguinte mostrou que sim.
        if (incerto && nomes && jaValem(nomes.bases, confirmadas)) return {};
        const temLugar = LADOS.some((l) => grupos[l].some((g) => noPainel(g, nomesRecusados) || naLinha(g, nomesRecusados)));
        if (temLugar && !telaAtrasada(erro)) return { noLugar: nomesRecusados };
        return { noRodape: { incerto, motivo: motivoDe(erro), dosNomes: true } };
    };
    const { noLugar, noRodape } = recusaDosNomes();
    const linhas = (lado: Lado) => {
        const cada = marcadas[lado].map(linhasDaBase);
        return cada.includes(null) ? null : cada.reduce<number>((soma, n) => soma + n!, 0);
    };

    // Como `enviando`, logo abaixo: não espera a próxima renderização.
    const enviandoNomes = useRef(false);
    const copiandoFormato = useIsMutating(COPIAS_DE_FORMATO) > 0;

    /** A regra que está na tela fica: a pessoa já fez algo com ela. */
    const fixar = (quais: EtapaConciliacao[]) => {
        setEscolhida((antes) => ({ ...antes, ...Object.fromEntries(quais.map((etapa) => [etapa, escolha[etapa]])) }));
        setTocadas((antes) => [...new Set([...antes, ...quais])]);
    };

    const mudar = (campos: Partial<Escolha>) => {
        if (enviandoNomes.current) return;
        const nova = { ...escolhida, ...campos };
        setEscolhida(nova);
        setTocadas((antes) => [...new Set([...antes, ...PASSOS.map((p) => p.id).filter((etapa) => etapa in campos)])]);
        if ("a" in campos || "b" in campos) setEnvioFeito(null);
        // A falta fala da regra que está na tela, que pode não ser a de `escolhida`.
        setFaltas((antes) => aindaFaltam(antes, { ...escolha, ...campos }));
        setCobradas((antes) => antes.filter((i) => nova.a.includes(i) || nova.b.includes(i)));
        setNomesRecusados(null);
        setRecusa(null);
        setMontada(null);
    };

    const reler = useReler();
    // O painel chama a de quando a pessoa clicou, e a tela pode ter mudado até a resposta chegar.
    const escolherASalva = useRef<(salva: RegraParaUsar) => void>(() => {});
    useEffect(() => {
        escolherASalva.current = (salva) => {
            const decidiu = (etapa: EtapaConciliacao) => salva[etapa] !== undefined;
            const todas = ETAPAS.map((e) => e.id);
            mudar({
                // Da desmarcada, a regra de antes fica no campo.
                ...Object.fromEntries(todas.filter(decidiu).map((etapa) => [etapa, salva[etapa] ?? escolha[etapa]])),
                etapas: todas.filter((etapa) => (decidiu(etapa) ? salva[etapa] != null : etapas.includes(etapa))),
            });
            // As respostas às perguntas das regras de antes não servem. Ficam as das etapas em que nada mudou.
            const ficam = nomes?.bases.flatMap((b) => b.colunas.filter((c) => !c.regras.some(decidiu)).map((c) => ondeFica(b.baseId, c.coluna))) ?? [];
            setNomesEscolhidos((antes) => Object.fromEntries(Object.entries(antes).filter(([onde]) => ficam.includes(onde))));
            setCobradas([]);
            setMontada(salva.conciliacao);
        };
    });
    /** Rejeita se a tela não puder usar a regra. */
    const usarASalva = async (salva: RegraParaUsar) => {
        // `vigente` descarta a que não está na lista.
        const valem = await Promise.all(
            PASSOS.map(async ({ id: etapa }) => {
                const lista = await reler(oTipo(etapa));
                return salva[etapa] == null || lista.some((r) => r.id === salva[etapa] && (r.ativa == null || !!r.ativa));
            }),
        );
        void cache.invalidateQueries({ queryKey: [oTipo("chaves").chave] });
        if (valem.includes(false)) throw new Error("a regra salva não está entre as ativas");
        escolherASalva.current(salva);
    };

    // Sair para corrigir uma regra e voltar não pode perder nada: as bases ficam no endereço, e o resto, na entrada
    // do histórico. Em texto, para o efeito só agir quando algo muda de verdade.
    const mexeuNasBases = LADOS.some((lado) => escolhida[lado] !== inicial.escolha[lado]);
    const busca = mexeuNasBases ? comAsBases(inicial.busca, escolhida) : inicial.busca;
    const trocadas = ETAPAS.map((e) => e.id).filter((etapa) => seguida.escolha[etapa] !== escolhida[etapa]);
    const guardada = JSON.stringify({ ...paraGuardar({ ...escolhida, nome: escrito ?? "" }, regras, marcadas), nomes: nomesEscolhidos, tocadas, trocadas });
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
            problema?.querySelector<HTMLElement>("[data-foco] button") ??
            problema?.querySelector<HTMLElement>(":is([role=checkbox], [role=combobox]):not(:disabled)") ??
            problema?.querySelector<HTMLElement>("button:not(:disabled), a[href]");
        alvo?.focus();
    }, [recusados]);

    const envio = useMutation({
        mutationFn: async (pedido: PedidoDeConciliacao) => {
            try {
                return await createConciliacao(pedido);
            } catch (erro) {
                await recarregarSeAtrasada(cache, erro);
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
    /** O identificador e as bases de cada pedido já feito nesta tela, com o que ela mostrava. */
    const envios = useRef(new Map<string, { identificador: string; bases: number[] }>());

    /** As faltas de um pedido têm lugar na tela de agora, e não vão sair dela com a regra. */
    const temLugar = useRef<(novas: Falta[]) => boolean>(() => true);
    useEffect(() => {
        temLugar.current = (novas) => !regraPorVir && dasRegras(novas, escolha).length > 0;
    });

    const conciliar = (e: FormEvent) => {
        e.preventDefault();
        // Com uma troca a caminho, a conciliação poderia sair com a coluna de antes. Com uma cópia de formato, com
        // ou sem as marcas de dinheiro, que mudam como as chaves comparam, e nada na tela diria qual das duas saiu.
        if (enviando.current || enviandoNomes.current || cache.isMutating(COPIAS_DE_FORMATO) > 0) return;
        setRecusa(null);
        if (noRodape) setNomesRecusados(null);
        if (Object.keys(problemas).length > 0 || faltaConferir) {
            setTentou(true);
            setCobradas(LADOS.flatMap((l) => comPergunta(l).flatMap((g) => g.bases.map((b) => b.id))));
            setRecusados((n) => n + 1);
            return;
        }
        enviando.current = true;
        setMontando(false);
        // Uma resposta que chegue agora não pode trocar a regra que foi no pedido, e de que a recusa vai falar.
        setEnvioFeito({ bases: basesDeAgora, regras: Object.fromEntries(etapas.map((etapa) => [etapa, escolha[etapa]])) });
        setTentou(false);
        setFaltas([]);
        const { mostrado, ...escolhido } = pedido;
        const texto = JSON.stringify([escolhido, oQueMudaOResultado(mostrado!)]);
        const identificador = envios.current.get(texto)?.identificador ?? novoIdentificador();
        envios.current.set(texto, { identificador, bases: [...pedido.basesContabeis, ...pedido.basesFiscais] });
        envio.mutate(
            { ...pedido, identificador },
            {
                onSuccess: () => navegar("/"),
                onError: (erro) => {
                    enviando.current = false;
                    const ausentes = (erro as { response?: { data?: { faltas?: FaltaDeColuna[] } } }).response?.data?.faltas;
                    const novas = comAsRegras(ausentes ?? [], escolha);
                    // Com o pedido a caminho, as bases e a regra podem ter mudado: aí, quem diz o motivo é o rodapé.
                    if (ausentes?.length && temLugar.current(novas)) {
                        setFaltas(novas);
                        // Se a base tem painel, é ele que aparece no lugar da falta.
                        setCobradas(ausentes.map((f) => f.baseId));
                        setRecusados((n) => n + 1);
                        return;
                    }
                    // Das faltas, o `error` não diz a coluna nem a base.
                    const motivo = [...new Set(novas.map((f) => f.mensagem))].join(" ") || motivoDe(erro);
                    setRecusa({ incerto: !naoCriou(erro), motivo });
                },
            },
        );
    };

    const escolherNome = (grupo: GrupoDeNomes, coluna: string, usar: string) => {
        fixar(grupo.colunas.find((c) => c.coluna === coluna)?.regras ?? []);
        setNomesEscolhidos((antes) => ({ ...antes, ...Object.fromEntries(grupo.bases.map((b) => [ondeFica(b.id, coluna), usar])) }));
        setNomesRecusados(null);
        setRecusa(null);
    };

    const confirmarNomes = async (confirmadas: NomeConfirmado[], daLinha?: string) => {
        // A resposta de uma gravação feita junto da cópia do formato podia ser de antes das marcas.
        if (enviandoNomes.current || cache.isMutating(COPIAS_DE_FORMATO) > 0) return;
        enviandoNomes.current = true;
        setCongeladas({ bases, regras, servem, destas });
        const gravadas = nomes?.bases.flatMap((b) => b.colunas.filter((c) => confirmadas.some((x) => x.baseId === b.baseId && x.coluna === c.coluna)));
        fixar(gravadas?.flatMap((c) => c.regras) ?? []);
        setNomesRecusados(null);
        setRecusa(null);
        try {
            await confirmar(confirmadas);
        } catch (erro) {
            setNomesRecusados({ confirmadas, daLinha, erro });
            return;
        } finally {
            enviandoNomes.current = false;
            setCongeladas(null);
        }
        // Se um dia a pergunta voltar, é porque a resposta não serviu.
        const gravados = confirmadas.map((c) => ondeFica(c.baseId, c.coluna));
        setNomesEscolhidos((antes) => Object.fromEntries(Object.entries(antes).filter(([onde]) => !gravados.includes(onde))));
        setCobradas((antes) => antes.filter((i) => !confirmadas.some((c) => c.baseId === i)));
        setFaltas([]);
    };

    /** O mesmo pedido com esta base, agora, dá outro resultado: repetir o de antes traria a conciliação feita sem as marcas. */
    const formatoMudou = (baseId: number) => {
        const comEla = [...envios.current].filter(([, { bases }]) => bases.includes(baseId));
        if (comEla.length === 0) return;
        comEla.forEach(([texto]) => envios.current.delete(texto));
        setRecusa(null);
    };
    const enviada = envio.isPending || envio.isSuccess;

    const lida = (b: Base) => !!b.tabela_sqlite && !lendo(b);
    const convite = LADOS.every((l) => marcadas[l].some(lida)) && {
        destaque:
            ativas(regras, "conciliacao").length === 0 ||
            naoEDestasBases(deAntes ? undefined : nomes, regras.conciliacao.find((r) => r.id === escolha.conciliacao)),
        travado: gravandoNomes || copiandoFormato || enviada,
        aoAceitar: () => setMontando(true),
    };

    const lado = (qual: Lado) => (
        <LadoDaNova
            lado={qual}
            titulo={`${id}-${qual}`}
            bases={basesDoLado(bases, qual)}
            marcadas={marcadas[qual]}
            aoMarcar={(i, sim) => mudar({ [qual]: sim ? [...escolhida[qual], i] : escolhida[qual].filter((outra) => outra !== i) })}
            semUso={motivoDoLado(etapas, qual)}
            // Sem regra de conciliação, as bases dos dois lados servem para montar uma.
            apagaSemUso={ativas(regras, "conciliacao").length > 0}
            problema={visiveis[qual]}
            impedimento={impedimento(qual)}
            faltas={dasRegras(faltas, escolha).filter((f) => f.lado === qual)}
            grupos={grupos[qual]}
            nomes={{
                escolhidos: nomesEscolhidos,
                cobradas,
                esperando: deAntes || copiandoFormato,
                recusados: noLugar ?? null,
                aoEscolher: escolherNome,
                aoConfirmar: confirmarNomes,
                regras: etapas.flatMap((tipo) => (escolha[tipo] ? [{ tipo, id: escolha[tipo] }] : [])),
            }}
            formato={{ travada: gravandoNomes || enviada, aoMudar: formatoMudou }}
        />
    );

    return (
        <>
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
                <GravandoNomesProvider value={gravandoNomes}>
                    <div className="mx-5 grid min-h-0 flex-1" style={{ gridTemplateColumns: COLUNAS, gridTemplateRows: "minmax(0,1fr)" }}>
                        {lado("a")}
                        <div
                            role="group"
                            aria-labelledby={`${id}-regras`}
                            className="relative min-h-0 min-w-0 space-y-3 overflow-y-auto border-x-2 border-foreground bg-card px-4 py-3 text-sm"
                        >
                            <NomeDaNova escrito={escrito} sugerido={sugerido} aoEscrever={setEscrito} />
                            <RegrasDaNova
                                regras={regras}
                                escolha={escolha}
                                porServir={destas ? seguida.porServir : []}
                                aoMudar={mudar}
                                problemas={visiveis}
                                convite={convite || null}
                                montada={montada === escolha.conciliacao}
                            />
                        </div>
                        {lado("b")}
                    </div>
                </GravandoNomesProvider>
                <RodapeDaNova
                    frase={oQueVaiAcontecer(etapas, { a: linhas("a"), b: linhas("b") }, problemas)}
                    recusa={recusa ?? noRodape ?? null}
                    enviando={enviada}
                    gravando={gravandoNomes ? "Gravando os nomes…" : copiandoFormato ? "Copiando o formato…" : null}
                />
            </form>
            {/* Fora do formulário: os eventos do painel subiriam até ele. */}
            <PainelDaSugestao aberto={montando} bases={marcadas} aoFechar={() => setMontando(false)} aoSalvar={usarASalva} />
        </>
    );
}
