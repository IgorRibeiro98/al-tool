import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Campo } from "@/components/razonete/Campo";
import { ELO } from "@/components/razonete/estilo";
import { Checkbox } from "@/components/ui/checkbox";
import { explicarFalha } from "@/hooks/useNotas";
import { cn } from "@/lib/utils";
import { createConfigConciliacao, deleteConfigConciliacao, getConfigConciliacao, updateConfigConciliacao } from "@/services/configsService";
import type { KeyRow } from "@/types/configs";
import { Acao, Aviso, LadoSemUso, LinhaCampo, RegraNoT, SeletorBase, SeletorColuna } from "./CamposDaRegra";
import { ehAvulsa, type ChaveCadastrada } from "./chavesCadastradas";
import { campoDaChave, chaveDaLinha, chaveNova, linhasDaRegra, nomeDoPar, paraEnvio, problemasDasChaves, type ChaveGravada } from "./chavesDaRegra";
import { lerReais, mostrarReais } from "./diferencaAceita";
import { FormularioDaRegra } from "./FormularioDaRegra";
import { AcoesDaLinha, ColunasDoPar, LinhaDaChave } from "./LinhaDaChave";
import { aoExcluirRegra, ondeSeUsa } from "./textos";
import { enderecoDaRegra, oTipo, type FormularioRegra } from "./tipos";
import { naLinha, useFormulario, type Definicao, type Problema } from "./useFormulario";
import { useLadoDaRegra } from "./useLadoDaRegra";
import { useRegrasDoTipo } from "./useRegras";
import { DA_REGRA } from "./volta";

type RegraDeConciliacao = ConfigConciliacao & { keys?: ChaveGravada[] };

type CamposDaConciliacao = {
    nome: string;
    base_contabil_id: number | null;
    base_fiscal_id: number | null;
    chaves: KeyRow[];
    coluna_conciliacao_contabil: string;
    coluna_conciliacao_fiscal: string;
    inverter_sinal_fiscal: boolean;
    /** Como está escrita. */
    diferenca: string;
};

const diferencaDe = (regra?: RegraDeConciliacao) => mostrarReais(regra?.limite_diferenca_imaterial ?? 0);

const CONCILIACAO: Definicao<RegraDeConciliacao, CamposDaConciliacao> = {
    tipo: oTipo("conciliacao"),
    vazia: {
        nome: "",
        base_contabil_id: null,
        base_fiscal_id: null,
        chaves: linhasDaRegra({}),
        coluna_conciliacao_contabil: "",
        coluna_conciliacao_fiscal: "",
        inverter_sinal_fiscal: false,
        diferenca: "1,00",
    },
    abrir: (regra) => ({
        nome: regra.nome ?? "",
        base_contabil_id: regra.base_contabil_id ?? null,
        base_fiscal_id: regra.base_fiscal_id ?? null,
        chaves: linhasDaRegra(regra),
        coluna_conciliacao_contabil: regra.coluna_conciliacao_contabil ?? "",
        coluna_conciliacao_fiscal: regra.coluna_conciliacao_fiscal ?? "",
        inverter_sinal_fiscal: !!regra.inverter_sinal_fiscal,
        diferenca: diferencaDe(regra),
    }),
    paraEnviar: ({ chaves, diferenca, ...campos }, gravada) => ({
        ...campos,
        keys: paraEnvio(chaves),
        // A que ninguém mudou vai como estava, também se era nula.
        limite_diferenca_imaterial: gravada && diferenca === diferencaDe(gravada) ? gravada.limite_diferenca_imaterial : lerReais(diferenca).valor,
    }),
    ler: getConfigConciliacao,
    criar: createConfigConciliacao,
    mudar: updateConfigConciliacao,
    excluir: deleteConfigConciliacao,
    // A lista de chaves diz quais regras usam cada uma.
    tambem: [["chaves"]],
};

const Conciliacao: FormularioRegra = (props) => {
    const formulario = useFormulario(CONCILIACAO, props);
    const { campos, regra } = formulario;
    const outrosNomes = formulario.gravada?.outrosNomes;
    const [dito, setDito] = useState("");
    // O que se anunciou vale até a próxima ação.
    const mudar: typeof formulario.mudar = (novos) => {
        setDito("");
        formulario.mudar(novos);
    };
    const form = { ...formulario, mudar };
    const contabil = useLadoDaRegra("a", campos.base_contabil_id);
    const fiscal = useLadoDaRegra("b", campos.base_fiscal_id);
    const lista = useRegrasDoTipo<ChaveCadastrada>(oTipo("chaves"));
    // A avulsa não se escolhe: a regra compara os dois lados.
    const pares = { ...lista, data: lista.data?.filter((c) => !ehAvulsa(c)) };
    const chaves = campos.chaves.map((linha) => chaveDaLinha(linha, pares.data, regra));
    const opcoes = (pares.data ?? [])
        .map((par) => ({ valor: String(par.id), texto: nomeDoPar(par), detalhe: <ColunasDoPar par={par} contabil={contabil} fiscal={fiscal} /> }))
        .sort((x, y) => x.texto.localeCompare(y.texto, "pt-BR", { numeric: true }));

    const id = useId();
    // Quem está digitando ainda não errou.
    const [saiuDaDiferenca, setSaiuDaDiferenca] = useState(false);
    const diferenca = lerReais(campos.diferenca);

    const daContabil = contabil.problemas(campos, CONCILIACAO.tipo, "base_contabil_id", ["coluna_conciliacao_contabil"]);
    const daFiscal = fiscal.problemas(campos, CONCILIACAO.tipo, "base_fiscal_id", ["coluna_conciliacao_fiscal"]);
    const [dasBases, dosValores] = [true, false].map((base) => [...daContabil, ...daFiscal].filter((p) => p.campo.startsWith("base_") === base));
    const problemas: Problema<CamposDaConciliacao>[] = [
        ...dasBases,
        ...problemasDasChaves(chaves, [contabil, fiscal]),
        ...dosValores,
        ...(diferenca.erro ? [{ campo: "diferenca" as const, texto: diferenca.erro, jaDito: saiuDaDiferenca }] : []),
    ];

    const acao = (linha: KeyRow, qual: "subir" | "descer" | "remover") => naLinha("chaves", linha.id, qual);
    const nomeDa = (i: number) => chaves[i].nome || `A ${i + 1}ª chave`;
    const mover = (i: number, passo: -1 | 1) => {
        const novas = [...campos.chaves];
        [novas[i], novas[i + passo]] = [novas[i + passo], novas[i]];
        mudar({ chaves: novas });
        setDito(`${nomeDa(i)} agora é a ${i + passo + 1}ª chave`);
        const linha = campos.chaves[i];
        // Na ponta, o botão clicado some: o foco fica no outro da mesma chave.
        const [mesma, outra] = passo < 0 ? (["subir", "descer"] as const) : (["descer", "subir"] as const);
        form.focarDepois(acao(linha, mesma), acao(linha, outra));
    };
    const remover = (i: number) => {
        mudar({ chaves: campos.chaves.filter((_, j) => j !== i) });
        const ficaram = chaves.length - 1;
        const nome = chaves[i].nome && `, ${chaves[i].nome},`;
        // Quantas ficaram: tirar duas do mesmo lugar daria o mesmo texto, que não seria lido de novo.
        setDito(`A ${i + 1}ª chave${nome} saiu da regra. ${ficaram === 1 ? "Ficou" : "Ficaram"} ${ficaram}.`);
        form.focarDepois(campoDaChave(campos.chaves[i + 1] ?? campos.chaves[i - 1]));
    };
    const adicionar = () => {
        const nova = chaveNova();
        mudar({ chaves: [...campos.chaves, nova] });
        form.focarDepois(campoDaChave(nova));
    };
    const escolher = (linha: KeyRow, keys_pair_id: number) =>
        mudar({ chaves: campos.chaves.map((l) => (l.id === linha.id ? { ...l, mode: "pair", keys_pair_id, contabil_key_id: null, fiscal_key_id: null } : l)) });

    const doValor = fiscal.colunas?.find((c) => c.sqlite_name === campos.coluna_conciliacao_fiscal);
    // A mesma conta de `aviso_inversao_dupla`, no backend, que só avisa depois de rodar.
    const jaInvertida = !!doValor && (doValor.derivada === "INVERTER" || doValor.sqlite_name.startsWith("inverter"));

    return (
        <FormularioDaRegra form={form} problemas={problemas} uso={ondeSeUsa(CONCILIACAO.tipo, regra)} aoExcluir={aoExcluirRegra(CONCILIACAO.tipo, regra)}>
            <RegraNoT>
                <LinhaCampo
                    nome="Bases da regra"
                    detalhe="de onde vêm as colunas"
                    a={
                        <SeletorBase
                            {...form.ligar("base_contabil_id", problemas)}
                            nome="Base da regra"
                            lado={contabil}
                            aoEscolher={(base_contabil_id) => mudar({ base_contabil_id })}
                        />
                    }
                    b={
                        <SeletorBase
                            {...form.ligar("base_fiscal_id", problemas)}
                            nome="Base da regra"
                            lado={fiscal}
                            aoEscolher={(base_fiscal_id) => mudar({ base_fiscal_id })}
                        />
                    }
                />
                {chaves.map((chave, i) => (
                    <LinhaDaChave
                        key={chave.linha.id}
                        chave={chave}
                        lugar={i + 1}
                        lados={{ a: contabil, b: fiscal }}
                        opcoes={opcoes}
                        chegando={pares.isPending}
                        refCampo={form.refDe(campoDaChave(chave.linha))}
                        ditos={form.ditos(campoDaChave(chave.linha), problemas)}
                        outrosNomes={outrosNomes}
                        focarCampo={() => form.focar(campoDaChave(chave.linha))}
                        focarBase={(lado) => form.focar(lado === "a" ? "base_contabil_id" : "base_fiscal_id")}
                        aoEscolher={(par) => escolher(chave.linha, par)}
                        acoes={
                            chaves.length > 1 && (
                                <AcoesDaLinha
                                    oQue={`a ${i + 1}ª chave`}
                                    lugar={i + 1}
                                    quantas={chaves.length}
                                    refDe={(qual) => form.refDe(acao(chave.linha, qual))}
                                    aoMover={(passo) => mover(i, passo)}
                                    aoRemover={() => remover(i)}
                                    className="justify-center"
                                />
                            )
                        }
                    />
                ))}
                <LinhaCampo
                    a={<AdicionarChave pares={pares} aoAdicionar={adicionar} />}
                    b={chaves.length > 1 && <LadoSemUso>A 2ª chave só tenta o que a 1ª não casou</LadoSemUso>}
                />
                <LinhaCampo
                    nome="Valor comparado"
                    detalhe={
                        <>
                            <label className="inline-flex min-h-7 items-center gap-1.5 text-sm text-foreground">
                                <Checkbox
                                    aria-describedby={`${id}-inverter`}
                                    checked={campos.inverter_sinal_fiscal}
                                    onCheckedChange={(sim) => mudar({ inverter_sinal_fiscal: sim === true })}
                                />
                                Inverter o sinal
                            </label>
                            <p id={`${id}-inverter`}>quando a fiscal traz os valores com o sinal contrário ao da contábil</p>
                        </>
                    }
                    a={
                        <SeletorColuna
                            {...form.ligar("coluna_conciliacao_contabil", problemas)}
                            nome="Valor comparado"
                            lado={contabil}
                            valor={campos.coluna_conciliacao_contabil}
                            outrosNomes={outrosNomes}
                            focarBase={() => form.focar("base_contabil_id")}
                            aoEscolher={(coluna_conciliacao_contabil) => mudar({ coluna_conciliacao_contabil })}
                        />
                    }
                    b={
                        <SeletorColuna
                            {...form.ligar("coluna_conciliacao_fiscal", problemas)}
                            nome="Valor comparado"
                            lado={fiscal}
                            valor={campos.coluna_conciliacao_fiscal}
                            outrosNomes={outrosNomes}
                            focarBase={() => form.focar("base_fiscal_id")}
                            aoEscolher={(coluna_conciliacao_fiscal) => mudar({ coluna_conciliacao_fiscal })}
                            recado={
                                jaInvertida &&
                                campos.inverter_sinal_fiscal && (
                                    <Aviso>
                                        Esta coluna já vem com o sinal trocado. Com Inverter o sinal ligado, ele troca duas vezes. Desligue ou escolha a coluna
                                        original.
                                    </Aviso>
                                )
                            }
                        />
                    }
                />
                <LinhaCampo
                    nome="Diferença aceita (R$)"
                    detalhe={
                        <div className="text-foreground">
                            <Campo
                                {...form.ligar("diferenca", problemas)}
                                rotuloNaEspinha
                                rotulo="Diferença aceita (R$)"
                                explicadoPor={`${id}-diferenca`}
                                className="mx-auto mt-1 w-[110px] max-w-full [&_input]:text-right"
                                valor={campos.diferenca}
                                aoMudar={(texto) => {
                                    setSaiuDaDiferenca(false);
                                    mudar({ diferenca: texto });
                                }}
                                aoSair={() => {
                                    setSaiuDaDiferenca(true);
                                    const escrita = diferenca.erro ? campos.diferenca : mostrarReais(diferenca.valor);
                                    if (escrita !== campos.diferenca) mudar({ diferenca: escrita });
                                }}
                            />
                        </div>
                    }
                    b={
                        <p id={`${id}-diferenca`} className="text-muted-foreground">
                            {!diferenca.erro && (diferenca.valor > 0 ? "Até este valor sai como Diferença Imaterial" : "Nenhuma diferença é aceita")}
                        </p>
                    }
                />
            </RegraNoT>
            <p role="status" className="sr-only">
                {dito}
            </p>
        </FormularioDaRegra>
    );
};

/** Também o que há a dizer dos pares cadastrados, que são o que se escolhe em cada chave. */
function AdicionarChave({ pares, aoAdicionar }: { pares: Pick<ReturnType<typeof useRegrasDoTipo<ChaveCadastrada>>, "data" | "isError" | "error" | "refetch">; aoAdicionar: () => void }) {
    if (pares.isError && !pares.data) {
        return (
            <div>
                <p className="[overflow-wrap:anywhere]">{explicarFalha("Não foi possível carregar as chaves", pares.error)}</p>
                <Acao className="-ml-1" onClick={() => void pares.refetch()}>
                    Tentar de novo
                </Acao>
            </div>
        );
    }
    if (pares.data?.length === 0) {
        return (
            <p>
                Ainda não há chaves cadastradas.{" "}
                <Link to={enderecoDaRegra("chaves", "nova")} state={DA_REGRA} className={cn(ELO, "inline-flex min-h-7 items-center")}>
                    Criar chave
                </Link>
            </p>
        );
    }
    return (
        <Acao className="-ml-1" onClick={aoAdicionar}>
            Adicionar chave
        </Acao>
    );
}

export default Conciliacao;
