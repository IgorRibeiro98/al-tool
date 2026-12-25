import { createConfigCancelamento, deleteConfigCancelamento, getConfigCancelamento, updateConfigCancelamento } from "@/services/configsService";
import { LadoSemUso, LinhaCampo, RegraNoT, SeletorBase, SeletorColuna, TextoDaRegra } from "./CamposDaRegra";
import { FormularioDaRegra, RegraAtiva } from "./FormularioDaRegra";
import { aoExcluirRegra, ondeSeUsa } from "./textos";
import { oTipo, type FormularioRegra } from "./tipos";
import { useFormulario, type Definicao, type Problema } from "./useFormulario";
import { useLadoDaRegra } from "./useLadoDaRegra";

type CamposDoCancelamento = {
    nome: string;
    base_id: number | null;
    coluna_indicador: string;
    valor_cancelado: string;
    valor_nao_cancelado: string;
    ativa: boolean;
};

const CANCELAMENTO: Definicao<ConfigCancelamento, CamposDoCancelamento> = {
    tipo: oTipo("cancelamento"),
    vazia: { nome: "", base_id: null, coluna_indicador: "", valor_cancelado: "", valor_nao_cancelado: "", ativa: true },
    abrir: ({ nome, base_id, coluna_indicador, valor_cancelado, valor_nao_cancelado, ativa }) => ({
        nome: nome ?? "",
        base_id: base_id ?? null,
        coluna_indicador: coluna_indicador ?? "",
        valor_cancelado: valor_cancelado ?? "",
        valor_nao_cancelado: valor_nao_cancelado ?? "",
        ativa: !!ativa,
    }),
    paraEnviar: (campos) => campos,
    ler: getConfigCancelamento,
    criar: createConfigCancelamento,
    mudar: updateConfigCancelamento,
    excluir: deleteConfigCancelamento,
};

const Cancelamento: FormularioRegra = (props) => {
    const form = useFormulario(CANCELAMENTO, props);
    const { campos, mudar } = form;
    const fiscal = useLadoDaRegra("b", campos.base_id);
    const semValor = (campo: "valor_cancelado" | "valor_nao_cancelado", qual: string): Problema<CamposDoCancelamento>[] =>
        campos[campo].trim() ? [] : [{ campo, texto: `Diga o que está escrito na nota ${qual}.` }];
    const problemas = [
        ...fiscal.problemas(campos, CANCELAMENTO.tipo, "base_id", ["coluna_indicador"]),
        ...semValor("valor_cancelado", "cancelada"),
        ...semValor("valor_nao_cancelado", "válida"),
    ];
    return (
        <FormularioDaRegra form={form} problemas={problemas} uso={ondeSeUsa(CANCELAMENTO.tipo, form.regra)} aoExcluir={aoExcluirRegra(CANCELAMENTO.tipo, form.regra)}>
            <RegraNoT>
                <LinhaCampo
                    nome="Base da regra"
                    detalhe="de onde vêm as colunas"
                    a={<LadoSemUso>O cancelamento só olha a base fiscal</LadoSemUso>}
                    b={<SeletorBase {...form.ligar("base_id", problemas)} nome="Base da regra" lado={fiscal} aoEscolher={(base_id) => mudar({ base_id })} />}
                />
                <LinhaCampo
                    nome="Coluna que indica"
                    b={
                        <SeletorColuna
                            {...form.ligar("coluna_indicador", problemas)}
                            nome="Coluna que indica"
                            lado={fiscal}
                            valor={campos.coluna_indicador}
                            outrosNomes={form.gravada?.outrosNomes}
                            focarBase={() => form.focar("base_id")}
                            aoEscolher={(coluna_indicador) => mudar({ coluna_indicador })}
                        />
                    }
                />
                <LinhaCampo
                    nome="Nota cancelada"
                    detalhe="separe vários por vírgula"
                    b={
                        <TextoDaRegra
                            {...form.ligar("valor_cancelado", problemas)}
                            nome="Nota cancelada"
                            lado="b"
                            valor={campos.valor_cancelado}
                            aoMudar={(valor_cancelado) => mudar({ valor_cancelado })}
                        />
                    }
                />
                <LinhaCampo
                    nome="Nota válida"
                    detalhe="outro valor gera aviso"
                    b={
                        <TextoDaRegra
                            {...form.ligar("valor_nao_cancelado", problemas)}
                            nome="Nota válida"
                            lado="b"
                            valor={campos.valor_nao_cancelado}
                            aoMudar={(valor_nao_cancelado) => mudar({ valor_nao_cancelado })}
                        />
                    }
                />
            </RegraNoT>
            <RegraAtiva ativa={campos.ativa} aoMudar={(ativa) => mudar({ ativa })} />
        </FormularioDaRegra>
    );
};

export default Cancelamento;
