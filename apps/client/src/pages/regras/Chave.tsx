import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Campo } from "@/components/razonete/Campo";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ELO, ficha } from "@/components/razonete/estilo";
import { LADOS, NOME_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { Acao, Aviso, LadoSemUso, LinhaCampo, RegraNoT } from "./CamposDaRegra";
import { CAMPO_DO_LADO, completadaEm, ehAvulsa, excluirChave, ladoCerto, lerChave, type ChaveCadastrada, type ChaveDoLado } from "./chavesCadastradas";
import { colunasDesiguais, quaisColunas } from "./chavesDaRegra";
import { FormularioDaRegra } from "./FormularioDaRegra";
import { AcoesDaLinha, Fichas } from "./LinhaDaChave";
import { PainelDeColunas } from "./PainelDeColunas";
import { OndeEhUsada, QuemMaisMuda } from "./QuemUsaAChave";
import { API_CHAVES, salvarChave, type RascunhoChave } from "./salvarChave";
import { algunsNomes, ondeSeUsaAChave } from "./textos";
import { enderecoDaRegra, oTipo, type FormularioRegra } from "./tipos";
import { naLinha, novaLinha, useFormulario, type Definicao, type Problema } from "./useFormulario";
import { useLadoDaChave } from "./useLadoDaChave";
import { nomeDaRegra, useRegrasDoTipo } from "./useRegras";
import { aoExcluirChave, quemMaisMuda, usosDaChave, type RegraQueCita } from "./usosDaChave";

type Coluna = { id: string; coluna: string };
type CamposDaChave = {
    nome: string;
    descricao: string;
    /** O lado não existe, e ninguém pediu para completar. */
    falta_a: boolean;
    falta_b: boolean;
    /** "": todos. */
    subtipo_a: string;
    subtipo_b: string;
    colunas_a: Coluna[];
    colunas_b: Coluna[];
};

const subtipoDe = (chave?: ChaveDoLado | null) => chave?.base_subtipo ?? "";
const colunasDe = (chave?: ChaveDoLado | null): Coluna[] => (chave?.columns ?? []).map((coluna, i) => ({ id: String(i), coluna }));

function rascunhoDe(campos: CamposDaChave, gravada?: ChaveCadastrada): RascunhoChave {
    const lado = (l: Lado) => {
        if (campos[`falta_${l}`]) return null;
        const chave = gravada?.[CAMPO_DO_LADO[l]];
        const serve = !!chave && (ehAvulsa(gravada) || ladoCerto(chave, l));
        return { chaveId: serve ? chave.id : null, subtipo: campos[`subtipo_${l}`] || null, colunas: campos[`colunas_${l}`].map((c) => c.coluna) };
    };
    return { nome: campos.nome, descricao: campos.descricao || null, a: lado("a"), b: lado("b") };
}

type Corpo = { campos: CamposDaChave; gravada?: ChaveCadastrada };

const CHAVE: Definicao<ChaveCadastrada, CamposDaChave> = {
    tipo: oTipo("chaves"),
    vazia: { nome: "", descricao: "", falta_a: false, falta_b: false, subtipo_a: "", subtipo_b: "", colunas_a: [], colunas_b: [] },
    abrir: ({ nome, descricao, contabil_key: a, fiscal_key: b }) => ({
        nome: nome ?? "",
        descricao: descricao ?? "",
        falta_a: !a,
        falta_b: !b,
        subtipo_a: subtipoDe(a),
        subtipo_b: subtipoDe(b),
        colunas_a: colunasDe(a),
        colunas_b: colunasDe(b),
    }),
    paraEnviar: (campos, gravada): Corpo => ({ campos, gravada }),
    ler: lerChave,
    // Sem a gravada: se outra janela a excluiu, os lados dela podem ter ido junto.
    criar: async ({ campos }: Corpo) => ({ data: await salvarChave(null, rascunhoDe(campos), API_CHAVES) }),
    mudar: async (id, { campos, gravada }: Corpo) => ({ data: await salvarChave(id > 0 ? id : null, rascunhoDe(campos, gravada), API_CHAVES, gravada) }),
    excluir: excluirChave,
    // As de Nova atribuição, quantas chaves há em cada subtipo e as colunas que as regras mostram.
    tambem: [["keysPairs"], ["baseSubtypes"], ["configsConciliacao"]],
};

const PLURAL = { a: "contábeis", b: "fiscais" };

const Chave: FormularioRegra = (props) => {
    const [abertos, setAbertos] = useState({ a: props.id == null, b: props.id == null });
    const abrirLado = (l: Lado, aberto: boolean) => setAbertos((antes) => ({ ...antes, [l]: aberto }));
    const formulario = useFormulario(CHAVE, {
        ...props,
        aoSalvar: (id) => {
            setAbertos({ a: false, b: false });
            props.aoSalvar(id);
        },
    });
    const { campos, regra } = formulario;
    const [dito, setDito] = useState("");
    // O que se anunciou vale até a próxima ação.
    const mudar: typeof formulario.mudar = (novos) => {
        setDito("");
        formulario.mudar(novos);
    };
    const form = { ...formulario, mudar };
    const id = useId();

    const nomesDas = (l: Lado) => campos[`colunas_${l}`].map((c) => c.coluna);
    const contabil = useLadoDaChave("a", { subtipo: campos.subtipo_a, colunas: nomesDas("a"), versao: regra });
    const fiscal = useLadoDaChave("b", { subtipo: campos.subtipo_b, colunas: nomesDas("b"), versao: regra });
    const lados = { a: contabil, b: fiscal };
    const subtipos = useRegrasDoTipo<BaseSubtype>(oTipo("subtipos"));
    const { data: todas = [] } = useRegrasDoTipo<ChaveCadastrada>(CHAVE.tipo);
    const { data: regras = [] } = useRegrasDoTipo<RegraQueCita>(oTipo("conciliacao"));

    const usos = regra && usosDaChave(regra, todas, regras);
    const avulsa = !!regra && ehAvulsa(regra);
    const completada = regra && form.sumiu ? completadaEm(regra, todas) : undefined;

    const mudaMais = usos && !form.sumiu ? quemMaisMuda(rascunhoDe(campos, regra), regra, usos) : null;

    // ------------------------------------------------------------ o que há de errado

    const [quantasA, quantasB] = [campos.colunas_a.length, campos.colunas_b.length];
    const problemas = LADOS.flatMap((l): Problema<CamposDaChave>[] => {
        const campo = `colunas_${l}` as const;
        if (campos.falta_a && campos.falta_b) return [{ campo, texto: "Esta chave não tem nenhum dos lados. Complete os dois." }];
        if (campos[`falta_${l}`]) return [];
        if (campos[campo].length === 0) return [{ campo, texto: "Escolha as colunas.", por: [`falta_${l}`] }];
        const faltam = lados[l].faltam(nomesDas(l));
        if (faltam.length === 0) return [];
        const quais = quaisColunas(faltam.map(lados[l].tituloDaColuna));
        return [{ campo, texto: `A base ${lados[l].nomeDaBase} não tem ${quais}. Escolha outra base ou tire o que ela não tem.`, jaDito: true }];
    });
    if (!campos.falta_a && !campos.falta_b && quantasA > 0 && quantasB > 0 && quantasA !== quantasB) {
        problemas.push({
            campo: quantasA < quantasB ? "colunas_a" : "colunas_b",
            texto: `Os dois lados precisam do mesmo número de colunas. Há ${quantasA} na contábil e ${quantasB} na fiscal.`,
            por: ["colunas_a", "colunas_b", "falta_a", "falta_b"],
        });
    }

    // ------------------------------------------------------------ mexer nas colunas

    const tituloDa = (l: Lado, coluna: string) => lados[l].opcoesDeColuna.find((o) => o.valor === coluna)?.texto ?? lados[l].nomeDaColuna(coluna);
    const acao = (l: Lado, coluna: Coluna, qual: string) => naLinha(`colunas_${l}`, coluna.id, qual);
    const trocar = (l: Lado, novas: Coluna[]) => mudar({ [`colunas_${l}`]: novas });
    const mover = (l: Lado, i: number, passo: -1 | 1) => {
        const novas = [...campos[`colunas_${l}`]];
        const movida = novas[i];
        [novas[i], novas[i + passo]] = [novas[i + passo], movida];
        trocar(l, novas);
        setDito(`${tituloDa(l, movida.coluna)} agora é a ${i + passo + 1}ª coluna ${NOME_DO_LADO[l]}`);
        // Na ponta, o botão clicado some: o foco fica no outro da mesma coluna.
        const [mesma, outra] = passo < 0 ? ["subir", "descer"] : ["descer", "subir"];
        form.focarDepois(acao(l, movida, mesma), acao(l, movida, outra));
    };
    const remover = (l: Lado, i: number) => {
        const atuais = campos[`colunas_${l}`];
        const ficaram = atuais.length - 1;
        trocar(l, atuais.filter((_, j) => j !== i));
        const quantas = ficaram === 0 ? "Não ficou nenhuma" : ficaram === 1 ? "Ficou 1" : `Ficaram ${ficaram}`;
        setDito(`${tituloDa(l, atuais[i].coluna)} saiu das colunas ${PLURAL[l]}. ${quantas}.`);
        return atuais[i + 1] ?? atuais[i - 1];
    };
    const marcar = (l: Lado, coluna: string, sim: boolean) => {
        const atuais = campos[`colunas_${l}`];
        if (!sim) return void remover(l, nomesDas(l).indexOf(coluna));
        trocar(l, [...atuais, { id: novaLinha(), coluna }]);
        setDito(`${tituloDa(l, coluna)} é a ${atuais.length + 1}ª coluna ${NOME_DO_LADO[l]}`);
    };
    const abrirOuFechar = (l: Lado, aberto: boolean) => {
        abrirLado(l, aberto);
        form.focarDepois(`colunas_${l}`);
    };
    const completar = (l: Lado, sim: boolean) => {
        mudar({ [`falta_${l}`]: !sim, ...(!sim && { [`subtipo_${l}`]: "", [`colunas_${l}`]: [] }) });
        abrirOuFechar(l, sim);
    };

    // ------------------------------------------------------------ cada parte de um lado

    const dosDois = (parte: (l: Lado) => JSX.Element | null) => ({ a: parte("a"), b: parte("b") });

    const valePara = (l: Lado) => {
        if (campos[`falta_${l}`]) return null;
        const subtipo = campos[`subtipo_${l}`];
        const existe = !subtipos.data || !subtipo || subtipos.data.some((s) => s.name === subtipo);
        return (
            <CampoDeEscolha
                {...form.ligar(`subtipo_${l}`)}
                rotuloNaEspinha
                rotulo={`Vale para, ${NOME_DO_LADO[l]}`}
                valor={subtipo}
                nenhum="Todos os subtipos"
                opcoes={(subtipos.data ?? []).map(({ name }) => ({ valor: name, texto: name }))}
                sumiu={subtipo}
                aoEscolher={(novo) => mudar({ [`subtipo_${l}`]: novo })}
                recado={!existe && "Este subtipo foi excluído. Vale para as bases que ainda têm esse nome."}
            />
        );
    };

    const erroDas = (l: Lado) => {
        const erro = form.ditos(`colunas_${l}`, problemas)[0]?.texto;
        return (
            erro && (
                <p id={`${id}-${l}`} className="my-1.5 text-[13px] [overflow-wrap:anywhere]">
                    {erro}
                </p>
            )
        );
    };
    /** O que mais há a dizer das colunas de um lado, com a lista aberta ou fechada. */
    const recados = (l: Lado) => {
        const chave = regra?.[CAMPO_DO_LADO[l]];
        const trocada = chave && !avulsa && !ladoCerto(chave, l);
        const deQuem = usos?.divide[l].map((c) => nomeDaRegra(c, CHAVE.tipo)) ?? [];
        return (
            <div className="text-[13px] [overflow-wrap:anywhere]">
                {trocada && (
                    <p className="mt-1.5">
                        <Aviso>
                            Este lado aponta para uma chave {ladoCerto(chave, l === "a" ? "b" : "a") ? NOME_DO_LADO[l === "a" ? "b" : "a"] : "sem lado"}. Ela funciona
                            assim. Se você mudar este lado, uma {NOME_DO_LADO[l]} entra no lugar.
                        </Aviso>
                    </p>
                )}
                {deQuem.length > 0 && (
                    <p className="mt-1.5 text-muted-foreground">
                        O lado {NOME_DO_LADO[l]} também é de {algunsNomes(deQuem)}.
                    </p>
                )}
            </div>
        );
    };

    /** O botão que recebe o foco quando há algo errado nas colunas deste lado, e a lista está fechada. */
    const botaoDasColunas = (l: Lado) => {
        const falta = campos[`falta_${l}`];
        const erradoPor = form.ditos(`colunas_${l}`, problemas).length > 0 ? `${id}-${l}` : undefined;
        const texto = falta ? "Completar" : campos[`colunas_${l}`].length > 0 ? "Mudar colunas" : "Escolher colunas";
        return (
            <Acao
                ref={form.refDe(`colunas_${l}`)}
                aria-label={falta ? `Completar o lado ${NOME_DO_LADO[l]}` : `${texto}, ${NOME_DO_LADO[l]}`}
                aria-describedby={erradoPor}
                className="-ml-1 mt-1.5"
                onClick={() => (falta ? completar(l, true) : abrirOuFechar(l, true))}
            >
                {texto}
            </Acao>
        );
    };
    const oQueFalta = (l: Lado) => <p>Falta o lado {NOME_DO_LADO[l]}. Só com os dois lados a chave pode ser escolhida numa regra.</p>;

    const ladoFechado = (l: Lado) => (
        <>
            {campos[`falta_${l}`] ? (
                oQueFalta(l)
            ) : campos[`colunas_${l}`].length === 0 ? (
                <LadoSemUso>Nenhuma coluna escolhida</LadoSemUso>
            ) : (
                <Fichas numeradas={Math.max(quantasA, quantasB) > 2} rotulo={`Colunas, ${NOME_DO_LADO[l]}`} lado={lados[l]} colunas={nomesDas(l)} />
            )}
            {erroDas(l)}
            {recados(l)}
            {botaoDasColunas(l)}
        </>
    );

    const naPosicao = (l: Lado, i: number) => {
        const atuais = campos[`colunas_${l}`];
        const atual = atuais[i];
        const oQue = `${i + 1}ª coluna`;
        if (campos[`falta_${l}`]) return null;
        if (!atual) return <LadoSemUso>{Math.max(quantasA, quantasB) === 0 ? "Nenhuma coluna escolhida" : `Falta a ${oQue}`}</LadoSemUso>;
        return (
            <div className="flex flex-wrap items-center gap-x-3">
                <p className={cn("my-1", ficha(lados[l].faltam([atual.coluna]).length > 0))}>
                    <span className="sr-only">
                        {oQue} {NOME_DO_LADO[l]}:{" "}
                    </span>
                    {tituloDa(l, atual.coluna)}
                </p>
                {abertos[l] && (
                    <AcoesDaLinha
                        oQue={`a ${oQue} ${NOME_DO_LADO[l]}`}
                        lugar={i + 1}
                        quantas={atuais.length}
                        refDe={(qual) => form.refDe(acao(l, atual, qual))}
                        aoMover={(passo) => mover(l, i, passo)}
                        aoRemover={() => {
                            const vizinha = remover(l, i);
                            form.focarDepois(...(vizinha ? [acao(l, vizinha, "remover")] : []), `colunas_${l}`);
                        }}
                        className="-ml-1"
                    />
                )}
            </div>
        );
    };

    const deOndeVem = (l: Lado) => {
        if (!abertos[l] || campos[`falta_${l}`]) {
            return (
                <>
                    {campos[`falta_${l}`] && oQueFalta(l)}
                    {erroDas(l)}
                    {recados(l)}
                    {botaoDasColunas(l)}
                </>
            );
        }
        const faltava = !!regra && !form.sumiu && !regra[CAMPO_DO_LADO[l]];
        return (
            <>
                {/* Em cima: embaixo de uma lista comprida, ninguém o veria. */}
                {erroDas(l)}
                <PainelDeColunas
                    lado={lados[l]}
                    subtipo={campos[`subtipo_${l}`]}
                    escolhidas={nomesDas(l)}
                    aoMarcar={(coluna, sim) => marcar(l, coluna, sim)}
                    refPainel={form.refDe(`colunas_${l}`)}
                    erradoPor={form.ditos(`colunas_${l}`, problemas).length > 0 ? `${id}-${l}` : undefined}
                >
                    <Acao aria-label={`Pronto, ${NOME_DO_LADO[l]}`} className="-ml-1" onClick={() => abrirOuFechar(l, false)}>
                        Pronto
                    </Acao>
                    {faltava && <Acao onClick={() => completar(l, false)}>Deixar sem o lado {NOME_DO_LADO[l]}</Acao>}
                </PainelDeColunas>
                {recados(l)}
            </>
        );
    };

    const desiguais = colunasDesiguais({ colunas: { a: nomesDas("a"), b: nomesDas("b") } });
    const algumAberto = LADOS.some((l) => abertos[l] && !campos[`falta_${l}`]);
    const NA_MESMA_ORDEM = "na mesma ordem dos dois lados";

    return (
        <FormularioDaRegra
            form={form}
            problemas={problemas}
            uso={usos && ondeSeUsaAChave(usos.usos, [...usos.sozinho.a, ...usos.sozinho.b])}
            presa={!!usos?.usos.length}
            aoExcluir={usos ? aoExcluirChave(regra, usos) : ""}
            perguntaAoSalvar={mudaMais && { titulo: mudaMais.titulo, confirmar: "Mudar todas", texto: <QuemMaisMuda {...mudaMais} /> }}
            sumiuPorque={
                completada && (
                    <>
                        Esta chave já foi completada em outra janela, e agora é{" "}
                        <Link to={enderecoDaRegra("chaves", completada.id)} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                            {nomeDaRegra(completada, CHAVE.tipo)}
                        </Link>
                        .
                    </>
                )
            }
            descricao={
                <Campo
                    {...form.ligar("descricao")}
                    rotulo="Descrição"
                    opcional
                    dica="opcional"
                    className="mt-0"
                    valor={campos.descricao}
                    aoMudar={(descricao) => mudar({ descricao })}
                />
            }
        >
            <RegraNoT>
                <LinhaCampo nome="Vale para" {...dosDois(valePara)} />
                {algumAberto ? (
                    <>
                        {/* Antes das escolhidas: marcar uma põe uma linha embaixo, e a lista não foge do mouse. */}
                        <LinhaCampo
                            nome="Base das colunas"
                            detalhe={`só para escolher: a chave vale para qualquer base ${campos.subtipo_a || campos.subtipo_b ? "do subtipo " : ""}que tenha as colunas`}
                            {...dosDois(deOndeVem)}
                        />
                        {Array.from({ length: Math.max(quantasA, quantasB, 1) }, (_, i) => (
                            <LinhaCampo key={i} nome={`${i + 1}ª coluna`} detalhe={i === 0 && NA_MESMA_ORDEM} {...dosDois((l) => naPosicao(l, i))} />
                        ))}
                    </>
                ) : (
                    <LinhaCampo
                        nome="Colunas"
                        detalhe={
                            <>
                                {NA_MESMA_ORDEM}
                                {desiguais && (
                                    <p className="mt-1 text-foreground">
                                        <Aviso>{desiguais}</Aviso>
                                    </p>
                                )}
                            </>
                        }
                        {...dosDois(ladoFechado)}
                    />
                )}
            </RegraNoT>
            {usos && <OndeEhUsada {...usos} avulsa={avulsa} />}
            <p role="status" className="sr-only">
                {dito}
            </p>
        </FormularioDaRegra>
    );
};

export default Chave;
