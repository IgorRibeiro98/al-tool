import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams } from "react-router-dom";
import { NaBarra } from "@/components/BarraSuperior";
import { CarregandoPagina } from "@/components/Layout";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { mensagemDoErro, naoExiste, podeExistir, useNotas, useRodada } from "@/hooks/useNotas";
import { colunasVisiveis, completarPadrao, gravarEscolha, lerEscolha, quantasCabem, type EscolhaDeColunas } from "@/lib/colunasVisiveis";
import { shouldPollJob } from "@/lib/conciliacaoStatus";
import { usaBaseContabil, usaBaseFiscal } from "@/lib/etapas";
import { data } from "@/lib/formato";
import { cn } from "@/lib/utils";
import type { FiltroNotas, PaginaDeNotas } from "@/services/notasService";
import { BuscaNotas } from "./BuscaNotas";
import { escolherFiltro, filtrosDaComparacao, filtrosDosGrupos, type Lado } from "./filtros";
import { FiltrosSituacao } from "./FiltrosSituacao";
import { MenuColunas } from "./MenuColunas";
import { Falha, NaoAbriu, NaoExiste, NaoRodou, Rodando } from "./SemResultado";
import { NomeDoLado, TabelaNotas } from "./TabelaNotas";
import { TabelaSimples } from "./TabelaSimples";
import { useEndereco } from "./useEndereco";

const LADOS: Lado[] = ["a", "b"];
const NOMES = { a: "Contábil", b: "Fiscal" } as const;

function assinarLargura(avisar: () => void) {
    window.addEventListener("resize", avisar);
    return () => window.removeEventListener("resize", avisar);
}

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
    const porLado = useSyncExternalStore(assinarLargura, () => quantasCabem(window.innerWidth));
    const cabem = comparou ? porLado : porLado * 2;
    // Sem comparação, as de saída são só as que a etapa usou, e o indicador de cancelada não diz qual é a nota.
    const colunasDe = (inicio: PaginaDeNotas, l: Lado) => (comparou ? inicio.colunas[l] : completarPadrao(inicio.colunas[l], 4));
    const visiveisEm = (inicio: PaginaDeNotas, l: Lado) =>
        comparou || l === lado ? colunasVisiveis(colunasDe(inicio, l), escolha?.[l] ?? null, cabem).map((c) => c.nome) : [];

    const filtrosDe = (inicio: PaginaDeNotas, resumo = inicio.resumo) =>
        comparou ? filtrosDaComparacao(resumo.situacao) : filtrosDosGrupos(inicio.resumo.grupo[lado], resumo.grupo[lado], lado);
    const ondeBuscar = (opcoes: PaginaDeNotas["searchColumns"]) => (opcoes.find((o) => o.id === endereco.onde) ?? opcoes[0])?.id;

    const notas = useNotas(
        id,
        job?.status === "DONE",
        (inicio): FiltroNotas => ({
            page: endereco.pagina,
            ...escolherFiltro(filtrosDe(inicio), endereco.filtro).pedido,
            ...(endereco.busca && { search: endereco.busca, searchColumn: ondeBuscar(inicio.searchColumns) }),
            ...(comparou && endereco.porDiferenca && { ordem: "diferenca" }),
            colunasA: visiveisEm(inicio, "a"),
            colunasB: visiveisEm(inicio, "b"),
        }),
    );

    // Aberta durante a rodada, a tela dela continua até as notas chegarem: não volta ao carregamento.
    const [acompanhou, setAcompanhou] = useState(false);
    const rodando = shouldPollJob(job);
    useEffect(() => {
        if (rodando) setAcompanhou(true);
    }, [rodando]);

    // Página que não existe (endereço antigo): vai para a última.
    const ultima = notas.dados?.pagina.totalPages ?? 0;
    const passouDoFim = !notas.atualizando && ultima > 0 && endereco.pagina > ultima;
    useEffect(() => {
        if (passouDoFim) mudar({ p: String(ultima) }, true);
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
    const espera = !inicio || passouDoFim || (!dados && !notas.erro);
    if (rodando || (acompanhou && espera && !notas.erro)) return <Rodando titulo={titulo} apoio={apoio} job={job} />;
    if (!inicio && notas.erro) return <NaoAbriu mensagem={mensagemDoErro(notas.erro)} aoTentar={() => void notas.tentarDeNovo()} />;
    if (espera) return <CarregandoPagina />;

    const filtros = filtrosDe(inicio, dados?.pagina.resumo);
    const filtro = escolherFiltro(filtrosDe(inicio), endereco.filtro);
    const visiveis = { a: visiveisEm(inicio, "a"), b: visiveisEm(inicio, "b") };

    const aoEscolherColunas = (l: Lado, nomes: string[]) => {
        const deSaida = (x: Lado) => colunasDe(inicio, x).filter((c) => c.padrao).map((c) => c.nome);
        const nova = { a: escolha?.a ?? deSaida("a"), b: escolha?.b ?? deSaida("b"), [l]: nomes };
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
        // Do pedido, e não do endereço: enquanto o próximo filtro carrega, o aviso ainda é sobre o anterior.
        const daTabela = filtros.find((f) => f.pedido.situacao === pedido.situacao && f.pedido.grupo === pedido.grupo);
        const comuns = {
            pagina,
            pedido,
            lista,
            indice,
            aoSelecionar: (i: number) => setSelecao({ lista, id: pagina.data[i].id }),
            atualizando: notas.atualizando,
            aoAndar: (passo: 1 | -1) => {
                const p = Math.min(pagina.totalPages, Math.max(1, endereco.pagina + passo));
                mudar({ p: p === 1 ? null : String(p) });
            },
            vazio: (
                <>
                    <span>
                        {comparou ? "Nenhuma nota" : "Nenhuma linha"}
                        {pedido.search && ` com “${pedido.search}”`}
                        {daTabela && daTabela.id !== "todas" && ` em ${daTabela.nome}`}.
                    </span>
                    {pedido.search && (
                        <button
                            type="button"
                            onClick={limparBusca}
                            className="min-h-7 rounded font-semibold underline decoration-linha underline-offset-4 hover:decoration-foreground"
                        >
                            Limpar busca
                        </button>
                    )}
                </>
            ),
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
                    filtros={filtros}
                    atual={filtro.id}
                    aoEscolher={(s) => mudar({ s, p: null })}
                    contagem={comparou ? (dados?.pagina ?? inicio).resumo.situacao : undefined}
                >
                    <MenuColunas
                        lados={comparou ? LADOS : [lado]}
                        todas={inicio.colunas}
                        visiveis={visiveis}
                        cabem={cabem}
                        aoMudar={aoEscolherColunas}
                    />
                </FiltrosSituacao>
                <div className="flex min-h-0 flex-1 flex-col">
                    {!comparou && (
                        <CabecalhoDaBase
                            usadas={usadas}
                            lado={lado}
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
    bases,
    aoTrocar,
}: {
    usadas: Lado[];
    lado: Lado;
    bases: JobConciliacao["bases"];
    aoTrocar: (lado: Lado) => void;
}) {
    if (usadas.length < 2) {
        return (
            <div className="border-b-[3px] border-foreground px-2 pb-1.5">
                <NomeDoLado nome={NOMES[lado]} bases={<BasesDoLado bases={bases?.[lado]} />} />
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
                            l === lado ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                    >
                        {NOMES[l]}
                    </button>
                ))}
            </div>
            <span className="truncate pb-1.5 text-[13px] leading-5 text-muted-foreground">
                <BasesDoLado bases={bases?.[lado]} />
            </span>
        </div>
    );
}
