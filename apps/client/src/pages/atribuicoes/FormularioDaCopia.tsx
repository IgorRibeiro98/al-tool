import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Campo } from "@/components/razonete/Campo";
import { ELO } from "@/components/razonete/estilo";
import { Opcao, OpcaoUnica } from "@/components/razonete/Opcao";
import { RazoneteCabecalho } from "@/components/razonete/Razonete";
import { RodapeAcoes } from "@/components/razonete/RodapeAcoes";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { explicarFalha, mensagemDoErro } from "@/hooks/useNotas";
import { BASE_DO_LADO, LADOS, NOME_DO_LADO, outroLado, type Lado } from "@/lib/bases";
import { naoCriou, novoIdentificador } from "@/lib/envio";
import type { createRun, RecusaDaCopia } from "@/services/atribuicaoService";
import { usePlanilha } from "../bases/usePlanilha";
import { Problema } from "../conciliacoes/Problema";
import type { ChaveCadastrada } from "../regras/chavesCadastradas";
import { nomeDoPar } from "../regras/chavesDaRegra";
import { opcoesDeColuna, tituloDaDerivada } from "../regras/useLadoDaRegra";
import { ChavesDaCopia, type ChaveVista } from "./ChavesDaCopia";
import { ColunasDaOrigem } from "./ColunasDaOrigem";
import { colunasDoPar, comABase, comparacao, DE_SAIDA, ehAMesma, impedimento, porQueNaoServe, type Coluna, type Escolha, type Modo } from "./escolhaDaCopia";
import { EscolhaDeBase } from "./EscolhaDeBase";
import { oQueFalta, oQueVaiAcontecer, porQueNaoAparecem, naoTemMais, podemSerOutras, sairam, seraoRefeitas, type Pedaco } from "./textosDaCopia";
import { recusaDaCopia, useCopiar } from "./useCopiar";
import { useTitulosDasChaves } from "./useNovaAtribuicao";

const COLUNAS = "minmax(0,1fr) minmax(320px,1.15fr) minmax(0,1fr)";

/** Por que o clique não criou a cópia, ou não se sabe se criou. */
type Recusa = { incerto?: boolean; motivo: string; chaves?: Extract<RecusaDaCopia, { codigo: "CHAVES_MUDARAM" }>["chaves"] };


type Estado = { daLista?: boolean; nova?: Escolha } | null;

/** A base escolhida de um lado, com as colunas que a tabela dela tem agora. */
function useLadoDaCopia(bases: Base[], id: number | null) {
    const base = bases.find((b) => b.id === id);
    const motivo = base && impedimento(base);
    const { planilha, erro, tentarDeNovo } = usePlanilha(base, !!base && !motivo);
    const daTabela = motivo ? undefined : planilha;
    return {
        problema: id == null ? undefined : !base ? "Esta base foi excluída. Escolha outra." : (motivo ?? undefined),
        falha: !daTabela && !motivo && erro ? { mensagem: explicarFalha("Não foi possível carregar as colunas", erro), aoTentar: tentarDeNovo } : undefined,
        chegando: !!base && !motivo && !daTabela && !erro,
        /** Os nomes internos de todas, também das que já não estão na lista de colunas da base. */
        existentes: daTabela?.columns,
        colunas: daTabela?.colunas.filter((c) => daTabela.columns.includes(c.sqlite_name)),
        /** As que o app recalcula quando a coluna de valor muda. */
        derivadas: (daTabela?.coluna_valor && daTabela.colunas.filter((c) => c.derivada)) || [],
        colunaDeValor: daTabela?.coluna_valor,
    };
}

export function FormularioDaCopia({ bases, pares }: { bases: Base[]; pares: ChaveCadastrada[] }) {
    const estado = useLocation().state as Estado;
    const navegar = useNavigate();
    const id = useId();
    const daLista = !!estado?.daLista;
    const [escolha, setEscolha] = useState<Escolha>(() => ({ ...DE_SAIDA, ...estado?.nova }));
    const [tentou, setTentou] = useState(false);
    const [recusa, setRecusa] = useState<Recusa | null>(null);
    /** O que acaba de mudar com o sentido. */
    const [inverteu, setInverteu] = useState("");

    const { destino, modo, gravar } = escolha;
    const origem = outroLado(destino);
    const lados = { a: useLadoDaCopia(bases, escolha.bases.a), b: useLadoDaCopia(bases, escolha.bases.b) };
    const chegando = lados.a.chegando || lados.b.chegando;

    const existentes = { a: lados.a.existentes, b: lados.b.existentes };
    const titulo = useTitulosDasChaves(bases, pares, { a: lados.a.colunas, b: lados.b.colunas }, chegando);
    const servem = existentes.a && existentes.b ? pares.filter((par) => !porQueNaoServe(par, existentes, titulo)) : [];
    // Daí em diante ela é como as que a pessoa escolheu: se outra janela a muda ou a exclui, continua na lista, que diz isso.
    if (!escolha.chaves && servem.length === 1) setEscolha({ ...escolha, chaves: [servem[0].id], sozinha: true });
    const chaves = escolha.chaves ?? [];
    const vistas = useRef(new Map<number, ChaveVista>());
    useEffect(() => {
        for (const i of vistas.current.keys()) if (!chaves.includes(i)) vistas.current.delete(i);
        for (const par of pares) {
            if (chaves.includes(par.id) && !vistas.current.has(par.id)) vistas.current.set(par.id, { nome: nomeDoPar(par), colunas: colunasDoPar(par) });
        }
    });
    const naoServem = chaves.filter((i) => {
        const par = pares.find((p) => p.id === i);
        return !par || porQueNaoServe(par, existentes, titulo);
    });

    // Gravando, a ABS e a Inverter do destino são recalculadas: o que se copiasse para elas se perderia.
    const refeitas = gravar ? lados[destino].derivadas : [];
    const leituras = bases.find((b) => b.id === escolha.bases[origem])?.leituras;
    const semTitulo = new Set(lados[origem].colunas?.filter((c) => !c.excel_name?.trim()).map((c) => c.sqlite_name));
    const daOrigem: Coluna[] = opcoesDeColuna(lados[origem].colunas ?? []).map((o) => ({
        nome: o.valor,
        titulo: o.texto,
        ...(semTitulo.has(o.valor) && { de: `${escolha.bases[origem]}/${leituras ?? 0}` }),
    }));
    const oferecidas = daOrigem.filter((c) => !refeitas.some((r) => r.sqlite_name === c.nome));
    const deFora = daOrigem.filter((c) => !oferecidas.includes(c)).map((c) => c.titulo);
    // Sem as colunas da base, não dá para saber quais das escolhidas ela tem: valem todas.
    const conhecidas = !!lados[origem].colunas;
    const escolhidas = conhecidas ? escolha.colunas.flatMap((c) => oferecidas.find((o) => ehAMesma(o, c)) ?? []) : escolha.colunas;
    const perdidas = conhecidas ? escolha.colunas.filter((c) => !daOrigem.some((o) => ehAMesma(o, c))) : [];
    const duvidosas = perdidas.filter((c) => daOrigem.some((o) => o.nome === c.nome));
    const sumidas = perdidas.filter((c) => !duvidosas.includes(c));
    const titulosDoDestino = new Map(opcoesDeColuna(lados[destino].colunas ?? []).map((o) => [o.valor, o.texto]));
    const noDestino = existentes[destino] && new Map(existentes[destino].map((c) => [c, titulosDoDestino.get(c) ?? tituloDaDerivada(c, titulosDoDestino) ?? c]));
    const levaOValor = gravar && refeitas.length > 0 && escolhidas.some((c) => c.nome === lados[destino].colunaDeValor);

    const falta = {
        bases: LADOS.filter((lado) => !bases.some((b) => b.id === escolha.bases[lado])),
        chave: chaves.length === 0,
        colunas: escolhidas.length === 0,
    };
    const impedida = LADOS.find((lado) => lados[lado].problema || lados[lado].falha);
    const impede =
        oQueFalta(falta) ??
        (impedida && `A ${BASE_DO_LADO[impedida]} não pode ser usada agora.`) ??
        (naoServem.length > 0 ? `${naoServem.length === 1 ? "Uma chave não serve" : `${naoServem.length} chaves não servem`} a estas bases.` : null) ??
        (chegando ? "Carregando as colunas das bases." : null);
    const frase: Pedaco[] = impede
        ? [{ texto: impede }]
        : oQueVaiAcontecer({
              destino,
              modo,
              gravar,
              titulos: escolhidas.map((c) => c.titulo),
              jaExistem: noDestino ? escolhidas.filter((c) => noDestino.has(c.nome)).length : null,
          });

    const mudar = (campos: Partial<Escolha>) => {
        setEscolha((antes) => ({ ...antes, ...campos }));
        setInverteu("");
        setRecusa(null);
    };
    const inverter = () => {
        mudar({ destino: origem, colunas: [] });
        const n = escolhidas.length;
        const saiu = n === 1 ? "A coluna escolhida saiu: ela era" : `As ${n} colunas escolhidas saíram: elas eram`;
        setInverteu(n === 0 ? `Agora quem recebe é a ${NOME_DO_LADO[origem]}.` : `${saiu} da ${NOME_DO_LADO[origem]}.`);
    };
    const marcar = (coluna: Coluna, sim: boolean) => {
        const ficam = escolha.colunas.filter((c) => c.nome !== coluna.nome && !perdidas.includes(c));
        mudar({ colunas: sim ? [...ficam, coluna] : ficam });
    };

    // Sair para criar uma chave ou importar uma base e voltar não pode perder nada. Em texto, para o efeito só agir quando
    // algo muda de verdade.
    const guardada = JSON.stringify({ daLista, nova: escolha });
    useEffect(() => {
        navegar("/atribuicoes/new", { replace: true, state: JSON.parse(guardada) });
    }, [guardada, navegar]);

    // Depois de um clique que não passou, o foco vai para o primeiro problema.
    const formulario = useRef<HTMLFormElement>(null);
    const [recusados, setRecusados] = useState(0);
    useEffect(() => {
        if (recusados === 0) return;
        const problema = formulario.current?.querySelector("[data-problema]");
        const alvo = [":is([role=checkbox], [role=combobox])", "button", "a[href]"]
            .map((seletor) => problema?.querySelector<HTMLElement>(`${seletor}:not(:disabled)`))
            .find(Boolean);
        alvo?.focus();
    }, [recusados]);

    const { copiar, enviando } = useCopiar({
        // No lugar desta tela: Voltar, no resultado, leva para onde a pessoa estava antes dela.
        aoCriar: ({ id: criada, falhaAoIniciar }) => navegar(`/atribuicoes/${criada}`, { replace: true, state: { daLista, falhaAoIniciar } }),
        aoFalhar: (erro) => {
            const mudou = recusaDaCopia(erro);
            if (mudou?.codigo === "CHAVES_MUDARAM") return setRecusa({ motivo: "", chaves: mudou.chaves });
            if (mudou?.codigo === "COLUNAS_SUMIRAM") {
                const lado = LADOS.find((l) => escolha.bases[l] === mudou.base) ?? origem;
                const titulos = mudou.colunas.map((c) => escolhidas.find((e) => e.nome === c)?.titulo ?? titulo(lado, c) ?? c);
                return setRecusa({ motivo: naoTemMais(titulos, lado) });
            }
            const semResposta = !(erro as { response?: unknown }).response;
            setRecusa({
                incerto: !naoCriou(erro),
                motivo: mensagemDoErro(erro) ?? (semResposta ? "O app não respondeu." : "O app encontrou um erro que não soube explicar."),
            });
        },
    });
    const nomeDaChave = (qual: number) => vistas.current.get(qual)?.nome ?? "escolhida";
    const motivoDaRecusa =
        recusa?.chaves &&
        [
            ...recusa.chaves.map(({ id: qual, nome, colunas }) =>
                colunas
                    ? `A chave ${nome ?? nomeDaChave(qual)} mudou em Regras: agora compara ${comparacao({ a: colunas.contabil, b: colunas.fiscal }, titulo)}.`
                    : `A chave ${nomeDaChave(qual)} foi excluída em Regras.`,
            ),
            "Confira e copie de novo.",
        ].join(" ");
    const enviar = (e: FormEvent) => {
        e.preventDefault();
        if (enviando) return;
        setRecusa(null);
        if (impede) {
            setTentou(true);
            setRecusados((n) => n + 1);
            return;
        }
        const pedido: Parameters<typeof createRun>[0] = {
            nome: escolha.nome.trim() || undefined,
            baseOrigemId: escolha.bases[origem]!,
            baseDestinoId: escolha.bases[destino]!,
            modeWrite: modo,
            updateOriginalBase: gravar,
            selectedColumns: escolhidas.map((c) => c.nome),
            leiturasDaOrigem: escolhidas.some((c) => c.de) ? leituras : undefined,
            keysPairs: chaves.map((keysPairId, ordem) => {
                const { a: contabil, b: fiscal } = colunasDoPar(pares.find((p) => p.id === keysPairId)!);
                return { keysPairId, keyIdentifier: `CHAVE_${ordem + 1}`, ordem, colunas: { contabil, fiscal } };
            }),
        };
        // O mesmo pedido leva o mesmo identificador: a resposta que se perdeu pode ter sido a de uma cópia criada.
        const texto = JSON.stringify(pedido);
        const identificador = escolha.envios[texto] ?? novoIdentificador();
        setEscolha((antes) => ({ ...antes, envios: { ...antes.envios, [texto]: identificador } }));
        copiar({ ...pedido, identificador });
    };

    const lado = (qual: Lado) => (
        <div role="group" aria-labelledby={`${id}-${qual}`} className="relative flex min-h-0 min-w-0 flex-col overflow-y-auto px-4 py-3 text-sm">
            <EscolhaDeBase
                lado={qual}
                recebe={qual === destino}
                bases={bases}
                escolhida={escolha.bases[qual]}
                proposta={escolha.proposta === qual}
                problema={lados[qual].problema ?? (tentou && falta.bases.includes(qual) ? `Escolha a ${BASE_DO_LADO[qual]}.` : undefined)}
                falha={lados[qual].falha}
                aoEscolher={(base) => {
                    setEscolha((antes) => comABase(antes, bases, qual, base));
                    setInverteu("");
                    setRecusa(null);
                }}
            />
            {qual === destino ? (
                <div className="mt-2">
                    <Opcao
                        nome="Gravar também na base"
                        detalhe={
                            gravar ? (
                                <>
                                    O app não desfaz a cópia. Para voltar atrás, leia o arquivo de novo, em Bases, se ele ainda estiver guardado no app. Conciliações já feitas
                                    não mudam.
                                </>
                            ) : (
                                "Sem marcar, só o resultado muda"
                            )
                        }
                        marcada={gravar}
                        aoMudar={(sim) => mudar({ gravar: sim })}
                    />
                </div>
            ) : lados[qual].colunas ? (
                <ColunasDaOrigem
                    destino={destino}
                    colunas={oferecidas}
                    escolhidas={escolhidas}
                    noDestino={noDestino}
                    aoMarcar={marcar}
                    problema={tentou && falta.colunas ? "Escolha ao menos uma coluna." : undefined}
                    recados={[
                        ...(sumidas.length > 0 ? [sairam(sumidas.map((c) => c.titulo))] : []),
                        ...(duvidosas.length > 0 ? [podemSerOutras(duvidosas.map((c) => c.titulo))] : []),
                        ...(deFora.length > 0 ? [porQueNaoAparecem(deFora, destino)] : []),
                        ...(levaOValor ? [seraoRefeitas(refeitas.map((c) => c.excel_name?.trim() || c.sqlite_name), destino)] : []),
                    ]}
                />
            ) : (
                <p className="mt-2 leading-5 text-muted-foreground">
                    {lados[qual].chegando ? "Carregando as colunas" : !lados[qual].falha && !lados[qual].problema && "As colunas aparecem quando você escolher a base."}
                </p>
            )}
        </div>
    );

    const Seta = destino === "a" ? ArrowLeft : ArrowRight;
    const seta = <Seta aria-hidden="true" strokeWidth={1.75} className="size-4 shrink-0" />;
    return (
        <form ref={formulario} noValidate onSubmit={enviar} className="flex min-h-0 flex-1 flex-col">
            <RazoneteCabecalho
                semTabela
                className="mx-5 shrink-0"
                colunas={COLUNAS}
                esquerda={<h2 id={`${id}-a`} className="titulo">Contábil</h2>}
                centro={<h2 id={`${id}-copia`} className="titulo text-[17px] text-foreground">Cópia</h2>}
                direita={<h2 id={`${id}-b`} className="titulo text-right">Fiscal</h2>}
            />
            <div className="mx-5 grid min-h-0 flex-1" style={{ gridTemplateColumns: COLUNAS, gridTemplateRows: "minmax(0,1fr)" }}>
                {lado("a")}
                <div
                    role="group"
                    aria-labelledby={`${id}-copia`}
                    className="relative min-h-0 min-w-0 space-y-4 overflow-y-auto border-x-2 border-foreground bg-card px-4 py-3 text-sm"
                >
                    <div>
                        <Button type="button" variant="outline" className="h-auto min-h-8 w-full whitespace-normal px-3 py-1 font-semibold" title="Trocar o sentido" onClick={inverter}>
                            {destino === "a" && seta}
                            Da {NOME_DO_LADO[origem]} para a {NOME_DO_LADO[destino]}
                            <span className="sr-only">. Trocar o sentido</span>
                            {destino === "b" && seta}
                        </Button>
                        <p role="status" className={inverteu ? "mt-1.5 text-[13px] leading-5" : undefined}>
                            {inverteu}
                        </p>
                    </div>
                    <div>
                        <h3 className="mb-1 font-semibold leading-5">Procurar por</h3>
                        <ChavesDaCopia
                            pares={pares}
                            escolhidas={chaves}
                            vistas={vistas.current}
                            sozinha={escolha.sozinha && servem.length === 1}
                            existentes={existentes}
                            titulo={titulo}
                            problema={tentou && falta.chave ? "Escolha ao menos uma chave." : undefined}
                            aoMudar={(novas) => mudar({ chaves: novas, sozinha: false })}
                        />
                    </div>
                    <div>
                        <h3 id={`${id}-modo`} className="mb-1 font-semibold leading-5">Se a célula já tem valor</h3>
                        <RadioGroup aria-labelledby={`${id}-modo`} value={modo} onValueChange={(qual) => mudar({ modo: qual as Modo })} className="gap-0.5">
                            <OpcaoUnica valor="ONLY_EMPTY" nome="Manter o que está lá" detalhe="Preenche as vazias e as com 0, mas não 0,00 em texto" marcada={modo === "ONLY_EMPTY"} />
                            <OpcaoUnica valor="OVERWRITE" nome="Trocar pelo da origem" detalhe="Se a origem está vazia, mantém" marcada={modo === "OVERWRITE"} />
                        </RadioGroup>
                    </div>
                    <Campo rotulo="Nome" dica="opcional" opcional valor={escolha.nome} aoMudar={(nome) => setEscolha((antes) => ({ ...antes, nome }))} />
                </div>
                {lado("b")}
            </div>
            {recusa && (
                <div role="alert" className="shrink-0 border-t bg-card px-5 py-3">
                    <Problema className="text-sm">
                        <span className="font-semibold">{recusa.incerto ? "Não dá para saber se a cópia foi criada." : "A cópia não foi criada."}</span> {motivoDaRecusa ?? recusa.motivo}
                        {recusa.incerto && (
                            <>
                                {" Veja em "}
                                <Link to="/atribuicoes" className={ELO}>
                                    Atribuições
                                </Link>
                                {" ou tente de novo: a mesma cópia não é criada duas vezes."}
                            </>
                        )}
                    </Problema>
                </div>
            )}
            <RodapeAcoes
                resumo={
                    <p role="status" className="max-h-[30vh] overflow-y-auto text-pretty leading-5 [overflow-wrap:anywhere]">
                        {frase.map(({ texto, forte }, i) => (forte ? <b key={i}>{texto}</b> : texto))}
                    </p>
                }
            >
                {/* Depois do clique em copiar, sair daqui não cancela nada. */}
                <Button
                    type="button"
                    variant="ghost"
                    aria-disabled={enviando}
                    className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50"
                    onClick={() => !enviando && (daLista ? navegar(-1) : navegar("/atribuicoes"))}
                >
                    Cancelar
                </Button>
                {/* Travado de verdade, ele perderia o foco no clique que o travou. */}
                <Button type="submit" aria-disabled={enviando} className="h-9 px-3 aria-disabled:cursor-default aria-disabled:opacity-50">
                    Copiar colunas
                </Button>
            </RodapeAcoes>
        </form>
    );
}
