import { createConfigEstorno, deleteConfigEstorno, getConfigEstorno, updateConfigEstorno } from "@/services/configsService";
import { LadoSemUso, LinhaCampo, RegraNoT, SeletorBase, SeletorColuna } from "./CamposDaRegra";
import { FormularioDaRegra, RegraAtiva } from "./FormularioDaRegra";
import { aoExcluirRegra, ondeSeUsa } from "./textos";
import { oTipo, type FormularioRegra } from "./tipos";
import { useFormulario, type Definicao } from "./useFormulario";
import { useLadoDaRegra } from "./useLadoDaRegra";

type CamposDoEstorno = { nome: string; base_id: number | null; coluna_a: string; coluna_b: string; coluna_soma: string; ativa: boolean };

const ESTORNO: Definicao<ConfigEstorno, CamposDoEstorno> = {
    tipo: oTipo("estorno"),
    vazia: { nome: "", base_id: null, coluna_a: "", coluna_b: "", coluna_soma: "", ativa: true },
    abrir: ({ nome, base_id, coluna_a, coluna_b, coluna_soma, ativa }) => ({
        nome: nome ?? "",
        base_id: base_id ?? null,
        coluna_a: coluna_a ?? "",
        coluna_b: coluna_b ?? "",
        coluna_soma: coluna_soma ?? "",
        ativa: !!ativa,
    }),
    // O limite não aparece na tela: quem tem um diferente de zero não pode perdê-lo ao salvar outra coisa.
    paraEnviar: (campos, gravada) => ({ ...campos, limite_zero: gravada?.limite_zero ?? 0 }),
    ler: getConfigEstorno,
    criar: createConfigEstorno,
    mudar: updateConfigEstorno,
    excluir: deleteConfigEstorno,
};

const Estorno: FormularioRegra = (props) => {
    const form = useFormulario(ESTORNO, props);
    const { campos, mudar } = form;
    const contabil = useLadoDaRegra("a", campos.base_id);
    const problemas = contabil.problemas(campos, ESTORNO.tipo, "base_id", ["coluna_a", "coluna_b", "coluna_soma"]);
    return (
        <FormularioDaRegra form={form} problemas={problemas} uso={ondeSeUsa(ESTORNO.tipo, form.regra)} aoExcluir={aoExcluirRegra(ESTORNO.tipo, form.regra)}>
            <RegraNoT>
                <LinhaCampo
                    nome="Base da regra"
                    detalhe="de onde vêm as colunas"
                    a={<SeletorBase {...form.ligar("base_id", problemas)} nome="Base da regra" lado={contabil} aoEscolher={(base_id) => mudar({ base_id })} />}
                    b={<LadoSemUso>O estorno só olha a base contábil</LadoSemUso>}
                />
                <LinhaCampo
                    nome="Documento estornado"
                    a={
                        <SeletorColuna
                            {...form.ligar("coluna_a", problemas)}
                            nome="Documento estornado"
                            lado={contabil}
                            valor={campos.coluna_a}
                            outrosNomes={form.gravada?.outrosNomes}
                            focarBase={() => form.focar("base_id")}
                            aoEscolher={(coluna_a) => mudar({ coluna_a })}
                        />
                    }
                />
                <LinhaCampo
                    nome="Número do documento"
                    a={
                        <SeletorColuna
                            {...form.ligar("coluna_b", problemas)}
                            nome="Número do documento"
                            lado={contabil}
                            valor={campos.coluna_b}
                            outrosNomes={form.gravada?.outrosNomes}
                            focarBase={() => form.focar("base_id")}
                            aoEscolher={(coluna_b) => mudar({ coluna_b })}
                        />
                    }
                />
                <LinhaCampo
                    nome="Valor"
                    detalhe="a soma tem que zerar"
                    a={
                        <SeletorColuna
                            {...form.ligar("coluna_soma", problemas)}
                            nome="Valor"
                            lado={contabil}
                            valor={campos.coluna_soma}
                            outrosNomes={form.gravada?.outrosNomes}
                            focarBase={() => form.focar("base_id")}
                            aoEscolher={(coluna_soma) => mudar({ coluna_soma })}
                        />
                    }
                />
            </RegraNoT>
            <RegraAtiva ativa={campos.ativa} aoMudar={(ativa) => mudar({ ativa })} />
        </FormularioDaRegra>
    );
};

export default Estorno;
