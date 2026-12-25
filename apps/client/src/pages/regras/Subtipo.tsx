import { basesQueryKey } from "@/hooks/useBases";
import { createBaseSubtype, deleteBaseSubtype, getBaseSubtype, updateBaseSubtype } from "@/services/baseService";
import { FormularioDaRegra } from "./FormularioDaRegra";
import { aoExcluirSubtipo, ondeSeUsaOSubtipo } from "./textos";
import { oTipo, type FormularioRegra } from "./tipos";
import { useFormulario, type Definicao, type Problema } from "./useFormulario";
import { useRegrasDoTipo } from "./useRegras";

type CamposDoSubtipo = { nome: string };
type Corpo = { name: string };

const SUBTIPO: Definicao<BaseSubtype, CamposDoSubtipo> = {
    tipo: oTipo("subtipos"),
    vazia: { nome: "" },
    abrir: ({ name }) => ({ nome: name }),
    paraEnviar: ({ nome }): Corpo => ({ name: nome }),
    ler: getBaseSubtype,
    criar: (corpo) => createBaseSubtype(corpo as Corpo),
    mudar: (id, corpo) => updateBaseSubtype(id, corpo as Corpo),
    excluir: deleteBaseSubtype,
    // Bases e chaves guardam o nome do subtipo.
    tambem: [basesQueryKey, ["chaves"], ["keysPairs"]],
    campoDoConflito: "nome",
};

const mesmoNome = (x: string, y: string) => x.trim().toLocaleLowerCase("pt-BR") === y.trim().toLocaleLowerCase("pt-BR");

const Subtipo: FormularioRegra = (props) => {
    const form = useFormulario(SUBTIPO, props);
    const { data: subtipos = [] } = useRegrasDoTipo<BaseSubtype>(SUBTIPO.tipo);
    const outro = subtipos.find((s) => s.id !== props.id && mesmoNome(s.name, form.campos.nome));
    const problemas: Problema<CamposDoSubtipo>[] = outro ? [{ campo: "nome", texto: `Já existe um subtipo com esse nome: ${outro.name.trim()}.` }] : [];
    return (
        <FormularioDaRegra
            form={form}
            problemas={problemas}
            uso={form.regra && ondeSeUsaOSubtipo(form.regra)}
            aoExcluir={form.regra ? aoExcluirSubtipo(form.regra) : ""}
        />
    );
};

export default Subtipo;
