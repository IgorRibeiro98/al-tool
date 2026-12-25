import { useId, useState, type ComponentType } from "react";
import { Link } from "react-router-dom";
import { Campo } from "@/components/razonete/Campo";
import { ELO } from "@/components/razonete/estilo";
import { explicarFalha } from "@/hooks/useNotas";
import { LADOS, NOME_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { Aviso, LinhaCampo, RegraNoT } from "./CamposDaRegra";
import { CAMPO_DO_LADO, completadaEm, ehAvulsa, excluirChave, ladoCerto, lerChave, type ChaveCadastrada, type ChaveDoLado } from "./chavesCadastradas";
import { colunasDesiguais, quaisColunas } from "./chavesDaRegra";
import { FormularioDaRegra } from "./FormularioDaRegra";
import { ColunaNaLinha, ColunasEscolhidas, EscolhaDasColunas, ValePara, type Coluna, type LadoNaTela } from "./PartesDoLado";
import { OndeEhUsada, QuemMaisMuda } from "./QuemUsaAChave";
import { API_CHAVES, ladosQueMudam, salvarChave, type RascunhoChave } from "./salvarChave";
import { ondeSeUsaAChave, quantosUsam } from "./textos";
import { enderecoDaRegra, oTipo, type FormularioRegra } from "./tipos";
import { JaExplicado, naLinha, novaLinha, useFormulario, type Definicao, type Problema } from "./useFormulario";
import { useLadoDaChave } from "./useLadoDaChave";
import { nomeDaRegra, useRegrasDoTipo, useReler } from "./useRegras";
import type { Conferencia } from "./useSalvar";
import { aoExcluirChave, quemMaisMuda, usosDaChave, type RegraQueCita } from "./usosDaChave";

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

/** `separar`: os lados que ganham uma chave nova, para a de agora continuar como está para quem mais a usa. */
function rascunhoDe(campos: CamposDaChave, gravada?: ChaveCadastrada, separar: Lado[] = []): RascunhoChave {
    const lado = (l: Lado) => {
        if (campos[`falta_${l}`]) return null;
        const chave = gravada?.[CAMPO_DO_LADO[l]];
        const serve = !!chave && !separar.includes(l) && (ehAvulsa(gravada) || ladoCerto(chave, l));
        return { chaveId: serve ? chave.id : null, subtipo: campos[`subtipo_${l}`] || null, colunas: campos[`colunas_${l}`].map((c) => c.coluna) };
    };
    return { nome: campos.nome, descricao: campos.descricao || null, a: lado("a"), b: lado("b") };
}

type Corpo = { campos: CamposDaChave; gravada?: ChaveCadastrada; separar?: Lado[] };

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
    paraEnviar: (campos, gravada, separar): Corpo => ({ campos, gravada, separar: separar as Lado[] | undefined }),
    ler: lerChave,
    // Sem a gravada: se outra janela a excluiu, os lados dela podem ter ido junto.
    criar: async ({ campos }: Corpo) => ({ data: await salvarChave(null, rascunhoDe(campos), API_CHAVES) }),
    mudar: async (id, { campos, gravada, separar }: Corpo) => ({ data: await salvarChave(id > 0 ? id : null, rascunhoDe(campos, gravada, separar), API_CHAVES, gravada) }),
    excluir: excluirChave,
    // As de Nova atribuição, quantas chaves há em cada subtipo e as colunas que as regras mostram.
    tambem: [["keysPairs"], ["baseSubtypes"], ["configsConciliacao"]],
};

/** Mudou em outra janela desde que esta a leu? */
const mudouDesde = (antes: ChaveCadastrada, agora: ChaveCadastrada) => JSON.stringify(CHAVE.abrir(antes)) !== JSON.stringify(CHAVE.abrir(agora));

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
    const gravadosDe = (l: Lado) => {
        const chave = regra?.[CAMPO_DO_LADO[l]];
        return { subtipo: subtipoDe(chave), colunas: chave?.columns ?? [] };
    };
    const contabil = useLadoDaChave("a", { subtipo: campos.subtipo_a, colunas: nomesDas("a"), gravados: gravadosDe("a") });
    const fiscal = useLadoDaChave("b", { subtipo: campos.subtipo_b, colunas: nomesDas("b"), gravados: gravadosDe("b") });
    const lados = { a: contabil, b: fiscal };
    const subtipos = useRegrasDoTipo<BaseSubtype>(oTipo("subtipos"));
    const { data: todas = [] } = useRegrasDoTipo<ChaveCadastrada>(CHAVE.tipo);
    const deConciliacao = useRegrasDoTipo<RegraQueCita>(oTipo("conciliacao"));
    const reler = useReler();

    const usos = regra && usosDaChave(regra, todas, deConciliacao.data ?? []);
    // Sem as regras, não se sabe se alguma cita um lado sozinho: não saber não é ninguém usar.
    const sabeOnde = !!deConciliacao.data;
    const avulsa = !!regra && ehAvulsa(regra);
    const completada = regra && form.sumiu ? completadaEm(regra, todas) : undefined;

    const lerQuemUsa = async () => {
        const [chaves, regrasDeAgora] = await Promise.all([reler<ChaveCadastrada>(CHAVE.tipo), reler<RegraQueCita>(oTipo("conciliacao"))]);
        return { chaves, regras: regrasDeAgora, atual: chaves.find((c) => c.id === props.id) };
    };
    const completa = avulsa && !campos.falta_a && !campos.falta_b;
    const conferencia: Conferencia<ChaveCadastrada, Awaited<ReturnType<typeof lerQuemUsa>>> = {
        // Só o que muda num lado que já existe chega a mais alguém. A avulsa que outra janela já completou não se completa de novo.
        precisa: !!regra && !form.sumiu && (completa || ladosQueMudam(rascunhoDe(campos, regra), regra).length > 0),
        ler: lerQuemUsa,
        decidir: ({ chaves, regras, atual }, antes) => {
            if (!atual || !antes || mudouDesde(antes, atual)) return "parar";
            const rascunho = rascunhoDe(campos, atual);
            const muda = quemMaisMuda(rascunho, atual, chaves, regras, (l, coluna) => lados[l].tituloDaColuna(coluna) ?? coluna);
            if (!muda) return null;
            const [todasElas, soEsta] = [{ texto: "Mudar todas" }, { texto: "Mudar só esta", escolha: muda.lados }];
            return {
                titulo: muda.titulo,
                texto: <QuemMaisMuda {...muda} />,
                opcoes: muda.quebra ? [soEsta, todasElas] : [todasElas, soEsta],
                assinatura: JSON.stringify([muda, rascunho]),
            };
        },
    };
    const antesDeExcluir = async () => {
        const { chaves, regras, atual } = await lerQuemUsa();
        // A que não existe mais já sai da tela com a lista nova.
        if (!atual) throw new JaExplicado("Esta chave já foi excluída em outra janela.");
        const deAgora = usosDaChave(atual, chaves, regras);
        if (deAgora.usos.length > 0) throw new JaExplicado(`Esta chave passou a ser usada em ${quantosUsam(deAgora.usos)}, e não pode ser excluída enquanto estiver em uso.`);
        return aoExcluirChave(atual, deAgora);
    };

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

    const naTela = (l: Lado): LadoNaTela => {
        const chave = regra?.[CAMPO_DO_LADO[l]];
        return {
            l,
            lado: lados[l],
            falta: campos[`falta_${l}`],
            faltava: !!regra && !form.sumiu && !chave,
            aberto: abertos[l],
            subtipo: campos[`subtipo_${l}`],
            subtipos: subtipos.data,
            ligadoAoSubtipo: form.ligar(`subtipo_${l}`),
            colunas: campos[`colunas_${l}`],
            linhas: Math.max(quantasA, quantasB),
            erro: form.ditos(`colunas_${l}`, problemas)[0]?.texto,
            idDoErro: `${id}-${l}`,
            trocada: chave && !avulsa && !ladoCerto(chave, l) ? chave : undefined,
            deQuem: usos?.divide[l].map((c) => nomeDaRegra(c, CHAVE.tipo)) ?? [],
            outrosNomes: form.gravada?.[CAMPO_DO_LADO[l]]?.outrosNomes,
            tituloDa: (coluna) => tituloDa(l, coluna),
            refColunas: form.refDe(`colunas_${l}`),
            focarColunas: () => form.focar(`colunas_${l}`),
            refDaAcao: (coluna, qual) => form.refDe(acao(l, coluna, qual)),
            aoEscolherSubtipo: (novo) => mudar({ [`subtipo_${l}`]: novo }),
            aoAbrir: (aberto) => abrirOuFechar(l, aberto),
            aoCompletar: (sim) => completar(l, sim),
            aoMarcar: (coluna, sim) => marcar(l, coluna, sim),
            aoMover: (i, passo) => mover(l, i, passo),
            aoRemover: (i) => {
                const vizinha = remover(l, i);
                form.focarDepois(...(vizinha ? [acao(l, vizinha, "remover")] : []), `colunas_${l}`);
            },
        };
    };
    const daTela = { a: naTela("a"), b: naTela("b") };
    const dosDois = (Parte: ComponentType<LadoNaTela>) => ({ a: <Parte {...daTela.a} />, b: <Parte {...daTela.b} /> });

    const desiguais = colunasDesiguais({ colunas: { a: nomesDas("a"), b: nomesDas("b") } });
    const algumAberto = LADOS.some((l) => abertos[l] && !campos[`falta_${l}`]);
    const NA_MESMA_ORDEM = "na mesma ordem dos dois lados";

    return (
        <FormularioDaRegra
            form={form}
            problemas={problemas}
            uso={
                sabeOnde ? (
                    usos && ondeSeUsaAChave(usos.usos, [...usos.sozinho.a, ...usos.sozinho.b])
                ) : deConciliacao.isError ? (
                    <>
                        {explicarFalha("Não foi possível ver onde ela é usada", deConciliacao.error)}{" "}
                        <button type="button" onClick={() => void deConciliacao.refetch()} className={cn(ELO, "min-h-7")}>
                            Tentar de novo
                        </button>
                    </>
                ) : (
                    "Vendo onde ela é usada"
                )
            }
            presa={!!usos?.usos.length}
            aoExcluir={antesDeExcluir}
            conferencia={conferencia}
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
                <LinhaCampo nome="Vale para" {...dosDois(ValePara)} />
                {algumAberto ? (
                    <>
                        {/* Antes das escolhidas: marcar uma põe uma linha embaixo, e a lista não foge do mouse. */}
                        <LinhaCampo
                            nome="Base das colunas"
                            detalhe={`só para escolher: a chave vale para qualquer base ${campos.subtipo_a || campos.subtipo_b ? "do subtipo " : ""}que tenha as colunas`}
                            {...dosDois(EscolhaDasColunas)}
                        />
                        {Array.from({ length: Math.max(quantasA, quantasB, 1) }, (_, i) => (
                            <LinhaCampo key={i} nome={`${i + 1}ª coluna`} detalhe={i === 0 && NA_MESMA_ORDEM} a={<ColunaNaLinha {...daTela.a} i={i} />} b={<ColunaNaLinha {...daTela.b} i={i} />} />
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
                        {...dosDois(ColunasEscolhidas)}
                    />
                )}
            </RegraNoT>
            {usos && sabeOnde && <OndeEhUsada {...usos} avulsa={avulsa} />}
            <p role="status" className="sr-only">
                {dito}
            </p>
        </FormularioDaRegra>
    );
};

export default Chave;
