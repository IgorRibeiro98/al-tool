import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams } from "react-router-dom";
import { NaBarra } from "@/components/BarraSuperior";
import { CarregandoPagina } from "@/components/Layout";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { mensagemDoErro, naoExiste, podeExistir, useNotas, useRodada } from "@/hooks/useNotas";
import {
    colunasMarcadas,
    completarPadrao,
    gravarEscolha,
    lerEscolha,
    quantasCabem,
    trocarColuna,
    type EscolhaDeColunas,
} from "@/lib/colunasVisiveis";
import { shouldPollJob } from "@/lib/conciliacaoStatus";
import { usaBaseContabil, usaBaseFiscal } from "@/lib/etapas";
import { data } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { FiltroNotas, PaginaDeNotas } from "@/services/notasService";
import { BuscaNotas } from "./BuscaNotas";
import { escolherFiltro, filtrosDaComparacao, filtrosDosGrupos, LADOS, NOMES_DOS_LADOS, type Lado } from "./filtros";
import { FiltrosSituacao } from "./FiltrosSituacao";
import { colunasNaTela } from "./medidas";
import { MenuColunas } from "./MenuColunas";
import { Falha, NaoAbriu, NaoExiste, NaoRodou, Rodando } from "./SemResultado";
import { NomeDoLado, TabelaNotas } from "./TabelaNotas";
import { TabelaSimples } from "./TabelaSimples";
import { useEndereco } from "./useEndereco";

function assinarLargura(avisar: () => void) {
    window.addEventListener("resize", avisar);
    return () => window.removeEventListener("resize", avisar);
}

/** O que faz de duas páginas a mesma lista: filtro, lado, busca e ordem. */
const listaDe = (pedido?: FiltroNotas) =>
    JSON.stringify({ ...pedido, page: undefined, colunasA: undefined, colunasB: undefined });
const buscaDe = (pedido?: FiltroNotas) => JSON.stringify([pedido?.search, pedido?.searchColumn]);

/** "Razão 223, 10/2025 e 11/2025"; bases de nomes diferentes: "2 bases juntas", com os nomes no `title`. */
function BasesDoLado({ bases = [] }: { bases?: BaseDoJob[] }) {
    const descrever = (nome: string, delas: BaseDoJob[]) => {
        const periodos = delas.flatMap((b) => b.periodo || []);
        const ultimo = periodos.pop();
        return [nome, ultimo && [periodos.join(", "), ultimo].filter(Boolean).join(" e ")].filter(Boolean).join(", ");
    };
    if (bases.length === 0) return null;
    const mesma = bases.every((b) => b.nome === bases[0].nome);
    const completo = mesma ? descrever(bases[0].nome, bases) : bases.map((b) => descrever(b.nome, [b])).join("; ");
    return <span title={completo}>{mesma ? completo : `${bases.length} bases juntas`}</span>;
}

export default function Resultado() {
    const { id } = useParams();
    // Outra conciliação é outra tela: nada da anterior pode sobrar enquanto a nova carrega.
    return <Conciliacao key={id} id={Number(id)} />;
}

function Conciliacao({ id }: { id: number }) {
    const endereco = useEndereco();
    const { mudar } = endereco;
    const refBusca = useRef<HTMLInputElement>(null);

    const rodada = useRodada(id);
    const job = rodada.data?.job;
    const etapas = job?.etapas ?? [];
    const comparou = etapas.includes("conciliacao");
    const usadas = LADOS.filter((l) => (l === "a" ? usaBaseContabil(etapas) : usaBaseFiscal(etapas)));
    /** O lado aberto, em rodada que não comparou as bases. */
    const lado = usadas.find((l) => l === endereco.lado) ?? usadas[0] ?? "a";

    const regraId = job?.config_conciliacao_id ?? null;
    const [mudanca, setMudanca] = useState<EscolhaDeColunas | null>(null);
    const escolha = useMemo(() => mudanca ?? lerEscolha(regraId), [mudanca, regraId]);
    const largura = useSyncExternalStore(assinarLargura, () => window.innerWidth);
    const cabem = quantasCabem(largura) * (comparou ? 1 : 2);
    // Sem comparação, as de saída são só as que a etapa usou, e o indicador de cancelada não diz qual é a nota.
    const colunasDe = (inicio: PaginaDeNotas, l: Lado) => (comparou ? inicio.colunas[l] : completarPadrao(inicio.colunas[l], 4));
    const marcadasEm = (inicio: PaginaDeNotas, l: Lado) => colunasMarcadas(colunasDe(inicio, l), escolha?.[l] ?? null);
    /** Na ordem da escolha: é ela que diz quem sai quando não cabem todas. */
    const pedidasEm = (inicio: PaginaDeNotas, l: Lado) => (comparou || l === lado ? marcadasEm(inicio, l).slice(0, cabem) : []);

    const filtrosDe = (inicio: PaginaDeNotas, l: Lado, resumo: PaginaDeNotas["resumo"] | null) =>
        comparou
            ? filtrosDaComparacao(resumo && resumo.situacao)
            : filtrosDosGrupos(inicio.resumo.grupo[l], resumo && resumo.grupo[l], l);
    const filtroDe = (inicio: PaginaDeNotas) => escolherFiltro(filtrosDe(inicio, lado, inicio.resumo), endereco.filtro);
    const ondeBuscar = (opcoes: PaginaDeNotas["searchColumns"]) => (opcoes.find((o) => o.id === endereco.onde) ?? opcoes[0])?.id;

    const notas = useNotas(
        id,
        job?.status === "DONE",
        (inicio): FiltroNotas => ({
            page: endereco.pagina,
            ...filtroDe(inicio).pedido,
            ...(endereco.busca && { search: endereco.busca, searchColumn: ondeBuscar(inicio.searchColumns) }),
            ...(comparou && endereco.porDiferenca && { ordem: "diferenca" }),
            colunasA: pedidasEm(inicio, "a"),
            colunasB: pedidasEm(inicio, "b"),
        }),
    );

    // Aberta durante a rodada, a tela dela continua até as notas chegarem: não volta ao carregamento.
    const [acompanhou, setAcompanhou] = useState(false);
    const rodando = shouldPollJob(job);
    useEffect(() => {
        if (rodando) setAcompanhou(true);
    }, [rodando]);

    // Página além do fim (endereço antigo): chegou a última, e o endereço acompanha.
    const chegou = notas.atualizando ? undefined : notas.dados?.pedido.page;
    useEffect(() => {
        if (chegou && chegou !== endereco.pagina) mudar({ p: chegou === 1 ? null : String(chegou) }, true);
    });

    /** A nota marcada vale para a lista em que foi marcada; em outro filtro, busca ou página, é a primeira. */
    const [selecao, setSelecao] = useState({ lista: "", id: "" });
    const lista = JSON.stringify({ ...notas.dados?.pedido, colunasA: undefined, colunasB: undefined });
    const naPagina = notas.dados?.pagina.data ?? [];
    const marcada = selecao.lista === lista ? naPagina.findIndex((n) => n.id === selecao.id) : 0;
    /** A posição dela na página; a nota é `naPagina[indice]`. */
    const indice = Math.max(0, marcada);

    if (!podeExistir(id) || naoExiste(rodada.error) || naoExiste(notas.erro)) return <NaoExiste />;
    if (!job) {
        if (!rodada.isError) return <CarregandoPagina />;
        return <NaoAbriu mensagem={mensagemDoErro(rodada.error)} aoTentar={() => void rodada.refetch()} />;
    }

    const titulo = job.nome || `Conciliação ${job.id}`;
    const criada = data(job.created_at);
    const apoio = [criada && `Criada em ${criada}.`, !comparou && "Esta rodada não comparou as bases."].filter(Boolean).join(" ");
    if (job.status === "FAILED") return <NaoRodou titulo={titulo} apoio={apoio} job={job} />;

    const { inicio, dados } = notas;
    const espera = !inicio || (!dados && !notas.erro);
    if (rodando || (acompanhou && espera && !notas.erro)) return <Rodando titulo={titulo} apoio={apoio} job={job} />;
    if (!inicio && notas.erro) return <NaoAbriu mensagem={mensagemDoErro(notas.erro)} aoTentar={() => void notas.tentarDeNovo()} />;
    if (espera) return <CarregandoPagina />;

    // O que a pessoa acabou de clicar (filtro, lado, ordem) responde na hora, pelo endereço. O que descreve as linhas
    // sai do pedido que as trouxe. Se o pedido falhou, `inicio` só responde por quem não está buscando nada.
    const resumo = dados?.pagina.resumo ?? (endereco.busca ? null : inicio.resumo);
    const ladoDaTabela = dados?.pedido.lado ?? lado;

    const naTela = dados ? colunasNaTela(dados.pagina, dados.pedido, largura) : { a: [], b: [] };
    const marcadas = { a: marcadasEm(inicio, "a"), b: marcadasEm(inicio, "b") };
    const semEspaco = (l: Lado) => {
        const vieram = (l === "a" ? dados?.pedido.colunasA : dados?.pedido.colunasB) ?? [];
        return marcadas[l].filter((n, i) => i >= cabem || (vieram.includes(n) && !naTela[l].some((c) => c.nome === n)));
    };
    const aoTrocarColuna = (l: Lado, nome: string) => {
        const nova = {
            a: escolha?.a ?? marcadas.a,
            b: escolha?.b ?? marcadas.b,
            [l]: trocarColuna(colunasDe(inicio, l), escolha?.[l] ?? null, nome),
        };
        setMudanca(nova);
        gravarEscolha(regraId, nova);
    };
    const limparBusca = () => {
        mudar({ q: null, p: null }, true);
        refBusca.current?.focus();
    };

    const tabela = () => {
        if (!dados) return <Falha mensagem={mensagemDoErro(notas.erro)} aoTentar={() => void notas.tentarDeNovo()} />;
        const { pagina, pedido } = dados;
        const daTabela = filtrosDe(inicio, ladoDaTabela, pagina.resumo).find(
            (f) => f.pedido.situacao === pedido.situacao && f.pedido.grupo === pedido.grupo,
        );
        const mesmaLista = listaDe(pedido) === listaDe(notas.pedido);
        const atual = mesmaLista ? endereco.pagina : pagina.page;
        const comuns = {
            pagina,
            pedido,
            lista,
            indice,
            atual,
            colunas: naTela,
            aoSelecionar: (i: number) => setSelecao({ lista, id: pagina.data[i].id }),
            atualizando: notas.atualizando,
            aoAndar: (passo: 1 | -1) => {
                // O fim que se conhece é o da lista na tela: em outra, ainda não chegada, o passo pode cair fora dela.
                if (!mesmaLista) return;
                const p = Math.min(pagina.totalPages, Math.max(1, atual + passo));
                if (p !== atual) mudar({ p: p === 1 ? null : String(p) });
            },
            vazio: {
                texto: [
                    comparou ? "Nenhuma nota" : "Nenhuma linha",
                    pedido.search && ` com “${pedido.search}”`,
                    daTabela && daTabela.id !== "todas" && ` em ${daTabela.nome}`,
                    ".",
                ]
                    .filter(Boolean)
                    .join(""),
                aoLimpar: pedido.search ? limparBusca : undefined,
            },
        };
        if (!comparou) return <TabelaSimples {...comuns} />;
        return (
            <TabelaNotas
                {...comuns}
                bases={{ a: <BasesDoLado bases={job.bases?.a} />, b: <BasesDoLado bases={job.bases?.b} /> }}
                porDiferenca={endereco.porDiferenca}
                aoOrdenar={() => mudar({ o: endereco.porDiferenca ? null : "diferenca", p: null })}
            />
        );
    };

    return (
        <div className="flex h-full min-h-[420px] flex-col pb-2">
            <NaBarra>
                <BuscaNotas
                    refCampo={refBusca}
                    busca={endereco.busca}
                    aoBuscar={(q) => mudar({ q: q || null, p: null }, true)}
                    opcoes={inicio.searchColumns}
                    onde={ondeBuscar(inicio.searchColumns)}
                    aoMudarOnde={(c) => mudar({ c: c === inicio.searchColumns[0].id ? null : c, p: null }, true)}
                />
            </NaBarra>
            <CabecalhoPagina titulo={titulo} apoio={apoio} />
            <div className="mx-5 flex min-h-0 flex-1 flex-col gap-3">
                <FiltrosSituacao
                    filtros={filtrosDe(inicio, lado, resumo)}
                    atual={filtroDe(inicio).id}
                    aoEscolher={(s) => mudar({ s, p: null })}
                    contagem={comparou ? resumo && resumo.situacao : undefined}
                    antigas={!!dados && buscaDe(dados.pedido) !== buscaDe(notas.pedido)}
                >
                    <MenuColunas
                        lados={comparou ? LADOS : [lado]}
                        todas={inicio.colunas}
                        marcadas={marcadas}
                        semEspaco={{ a: semEspaco("a"), b: semEspaco("b") }}
                        aoTrocar={aoTrocarColuna}
                    />
                </FiltrosSituacao>
                <div className="flex min-h-0 flex-1 flex-col">
                    {!comparou && (
                        <CabecalhoDaBase
                            usadas={usadas}
                            lado={lado}
                            daTabela={ladoDaTabela}
                            bases={job.bases}
                            aoTrocar={(l) => mudar({ l: l === usadas[0] ? null : l, s: null, p: null })}
                        />
                    )}
                    {tabela()}
                </div>
            </div>
        </div>
    );
}

/** Em rodada que não comparou as bases: qual delas está na tela e, se as duas foram usadas, a troca. */
function CabecalhoDaBase({
    usadas,
    lado,
    daTabela,
    bases,
    aoTrocar,
}: {
    usadas: Lado[];
    /** O escolhido, que responde na hora. */
    lado: Lado;
    /** O das linhas na tela: enquanto as novas não chegam, o título é dele. */
    daTabela: Lado;
    bases: JobConciliacao["bases"];
    aoTrocar: (lado: Lado) => void;
}) {
    if (usadas.length < 2) {
        return (
            <div className="border-b-[3px] border-foreground px-2 pb-1.5">
                <NomeDoLado nome={NOMES_DOS_LADOS[daTabela]} bases={<BasesDoLado bases={bases?.[daTabela]} />} />
            </div>
        );
    }
    return (
        <div className="flex items-end gap-4 border-b-[3px] border-foreground">
            <div role="group" aria-label="Base" className="flex">
                {usadas.map((l) => (
                    <button
                        key={l}
                        type="button"
                        aria-pressed={l === lado}
                        onClick={() => aoTrocar(l)}
                        className={cn(
                            "titulo h-8 rounded-t-md px-3 text-[17px] transition-colors",
                            l === daTabela
                                ? "bg-foreground text-background"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground",
                        )}
                    >
                        {NOMES_DOS_LADOS[l]}
                    </button>
                ))}
            </div>
            <span className="truncate pb-1.5 text-[13px] leading-5 text-muted-foreground">
                <BasesDoLado bases={bases?.[daTabela]} />
            </span>
        </div>
    );
}
