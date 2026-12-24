import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation, useParams } from "react-router-dom";
import { CarregandoPagina } from "@/components/Layout";
import { Anuncio } from "@/components/razonete/Anuncio";
import { BarraEmCurso } from "@/components/razonete/BarraEmCurso";
import { ELO } from "@/components/razonete/estilo";
import { mensagemDoErro, naoExiste, podeExistir } from "@/hooks/useNotas";
import { NA_FILA } from "@/lib/conciliacaoStatus";
import { copiarSemMenosTipografico } from "@/lib/copiar";
import { cn } from "@/lib/utils";
import { isRunActive, type AtribuicaoRun } from "@/services/atribuicaoService";
import { BuscaNotas } from "../resultado/BuscaNotas";
import { Paginacao } from "../resultado/Paginacao";
import { Corpo } from "../resultado/SemResultado";
import { useEndereco } from "../resultado/useEndereco";
import { CabecalhoDaCopia, RecadoDoXlsx } from "./CabecalhoDaCopia";
import { Iniciar } from "./Iniciar";
import { NadaCasou, NaoAbriu, NaoExiste, ResultadoNaoAbriu, ResultadoSumiu } from "./SemResultadoDaCopia";
import { TabelaDaCopia } from "./TabelaDaCopia";
import { etapaDe, idDoNome, porQueNaoRodou, semPar, tituloDe } from "./textos";
import { useAtribuicao, useResultado } from "./useAtribuicao";
import { useBaixarXlsx } from "./useBaixarXlsx";
import { useIniciar } from "./useIniciar";

/** `falhaAoIniciar`: por que a que acaba de ser criada não começou. */
type Estado = { daLista?: boolean; falhaAoIniciar?: string } | null;

export default function ResultadoAtribuicao() {
    const { id } = useParams();
    // Outra atribuição é outra tela: nada da anterior pode sobrar enquanto a nova carrega.
    return <Tela key={id} id={Number(id)} />;
}

function Tela({ id }: { id: number }) {
    const [excluida, setExcluida] = useState(false);
    // Já saindo para a lista: ninguém mais pergunta por ela, e "não existe mais" não chega a aparecer.
    if (excluida) return null;
    return (
        <div className="flex h-full min-h-[420px] flex-col text-sm" onCopy={copiarSemMenosTipografico}>
            {podeExistir(id) ? <Conteudo id={id} aoExcluir={() => flushSync(() => setExcluida(true))} /> : <NaoExiste />}
        </div>
    );
}

function Conteudo({ id, aoExcluir }: { id: number; aoExcluir: () => void }) {
    const estado = useLocation().state as Estado;
    const { run, erro, anuncio, tentarDeNovo, atualizar } = useAtribuicao(id);
    const { pagina, busca, mudar } = useEndereco();
    const pronta = run?.status === "DONE";
    const { resultado, buscaDele, erro: erroDoResultado, antiga, tentarDeNovo: buscarResultado } = useResultado(id, pronta, pagina, busca);
    const xlsx = useBaixarXlsx(atualizar);
    const inicio = useIniciar(atualizar);
    const campo = useRef<HTMLInputElement>(null);

    // Página além do fim (endereço antigo): chegou a última, e o endereço acompanha.
    const chegou = antiga ? undefined : resultado?.page;
    useEffect(() => {
        if (chegou && chegou !== pagina) mudar({ p: chegou === 1 ? null : String(chegou) }, true);
    });
    // Uma função só: o campo de busca espera por ela, e recomeçaria a espera a cada renderização.
    const agora = useRef(mudar);
    agora.current = mudar;
    const buscar = useCallback((texto: string) => agora.current({ q: texto || null, p: null }, true), []);

    if (naoExiste(erro) || naoExiste(erroDoResultado)) return <NaoExiste />;
    if (!run) return erro ? <NaoAbriu mensagem={mensagemDoErro(erro)} aoTentar={tentarDeNovo} /> : <CarregandoPagina />;

    const temTabela = pronta && !!resultado && resultado.colunas.length > 0;
    const daLista = !!estado?.daLista;
    const corpo = () => {
        if (!pronta) return <SemRodar run={run} inicio={inicio} falhaAoIniciar={estado?.falhaAoIniciar} daLista={daLista} />;
        if (erroDoResultado && (!resultado || antiga)) {
            return <ResultadoNaoAbriu mensagem={mensagemDoErro(erroDoResultado)} aoTentar={buscarResultado} />;
        }
        if (!resultado) return <CarregandoPagina />;
        if (!temTabela) return <ResultadoSumiu daLista={daLista} />;
        if (resultado.total === 0 && !buscaDele && !busca) {
            return (
                <>
                    <div className="px-5 pb-3 empty:hidden">
                        <RecadoDoXlsx run={run} xlsx={xlsx} />
                    </div>
                    <NadaCasou run={run} daLista={daLista} />
                </>
            );
        }
        return (
            <>
                <div className="flex shrink-0 items-center gap-2 px-5 pb-3">
                    <BuscaNotas nome="Buscar linha" refCampo={campo} busca={busca} aoBuscar={buscar} />
                    <RecadoDoXlsx run={run} xlsx={xlsx} />
                </div>
                <div className="mx-5 flex min-h-0 flex-1 flex-col border-t-[3px] border-foreground">
                    {resultado.total > 0 ? (
                        <TabelaDaCopia run={run} resultado={resultado} antiga={antiga} />
                    ) : (
                        <div className="flex flex-wrap items-center gap-x-3 px-3 py-4">
                            <p role="status" className="leading-5 [overflow-wrap:anywhere]">
                                Nenhuma linha com “{buscaDele}”.
                            </p>
                            <button
                                type="button"
                                onClick={() => {
                                    campo.current?.focus(); // o botão vai sumir
                                    buscar("");
                                }}
                                className={cn(ELO, "min-h-7")}
                            >
                                Limpar busca
                            </button>
                        </div>
                    )}
                </div>
                <footer className="flex min-h-10 shrink-0 items-center justify-between gap-4 border-t bg-card px-5 py-1 text-[13px] leading-5">
                    <p className="min-w-0">{!buscaDele && semPar(run)}</p>
                    <Paginacao
                        pagina={resultado}
                        atual={antiga && buscaDele !== busca ? null : pagina}
                        vazio="Nenhuma linha"
                        // Sem criar um passo no histórico: Voltar é para a lista.
                        aoIr={(p) => mudar({ p: p === 1 ? null : String(p) }, true)}
                    />
                </footer>
            </>
        );
    };
    return (
        <>
            <Anuncio {...anuncio} />
            <CabecalhoDaCopia run={run} temResultado={temTabela} xlsx={xlsx} daLista={daLista} aoExcluir={aoExcluir} />
            {/* Recebe o foco de Iniciar, que some, e continua aqui em qualquer estado que venha depois. */}
            <div id={idDoNome(run.id)} role="group" aria-label={run.nome || tituloDe(run)} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
                {corpo()}
            </div>
        </>
    );
}

type SemRodarProps = { run: AtribuicaoRun; inicio: ReturnType<typeof useIniciar>; falhaAoIniciar?: string; daLista: boolean };

/** No lugar do resultado: por iniciar, na fila, rodando ou sem rodar. */
function SemRodar({ run, inicio, falhaAoIniciar, daLista }: SemRodarProps) {
    const [tentou, setTentou] = useState(false);
    const nome = run.nome || tituloDe(run);
    const falhou = run.status === "FAILED";
    const iniciar = {
        ...inicio,
        falha: (id: number) => inicio.falha(id) ?? (run.status === "CREATED" && !tentou ? falhaAoIniciar : undefined),
        iniciar: (id: number, botao: HTMLElement) => {
            setTentou(true);
            return inicio.iniciar(id, botao);
        },
    };
    return (
        <Corpo>
            <div className="max-w-[70ch]">
                {isRunActive(run.status) ? (
                    <>
                        {run.status === "RUNNING" && (
                            <div className="mb-2 max-w-sm">
                                <BarraEmCurso />
                            </div>
                        )}
                        <p role="status" className="font-semibold leading-5">
                            {run.status === "PENDING" ? NA_FILA : etapaDe(run)}
                        </p>
                        <p className="mt-1 leading-5 text-muted-foreground">O resultado aparece aqui quando a cópia terminar.</p>
                    </>
                ) : (
                    <Iniciar
                        run={run}
                        nome={nome}
                        inicio={iniciar}
                        verbo={falhou ? "Iniciar de novo" : "Iniciar"}
                        motivo={falhou ? porQueNaoRodou(run) : undefined}
                        original={run.erro_original}
                        daLista={daLista}
                        noLugar={daLista}
                    >
                        <h2 className="titulo flex items-center gap-1.5 text-[17px] leading-6">
                            {falhou && <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-marca-erro" />}
                            {falhou ? "Não rodou" : "Ainda não rodou"}
                        </h2>
                    </Iniciar>
                )}
            </div>
        </Corpo>
    );
}
