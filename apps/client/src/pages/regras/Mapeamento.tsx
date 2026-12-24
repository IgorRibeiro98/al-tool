import { useEffect, useRef } from "react";
import { NOME_DO_LADO } from "@/lib/bases";
import { buildMappingState } from "@/lib/mappingUtils";
import { createConfigMapeamento, deleteConfigMapeamento, getConfigMapeamento, updateConfigMapeamento } from "@/services/configsService";
import { Acao, LadoSemUso, LinhaCampo, RegraNoT, SeletorBase, SeletorColuna } from "./CamposDaRegra";
import { FormularioDaRegra } from "./FormularioDaRegra";
import { aoExcluirRegra, ondeSeUsa } from "./textos";
import { oTipo, type FormularioRegra } from "./tipos";
import { naLinha, novaLinha, useFormulario, type Definicao, type Problema } from "./useFormulario";
import { useLadoDaRegra } from "./useLadoDaRegra";

/** `incompleto`: outra versão gravou assim. O motor não o usa, mas só sai da regra se a pessoa remover. */
type ParDeColunas = { id: string; contabil: string; fiscal: string; incompleto: boolean };
type CamposDoMapeamento = { nome: string; base_contabil_id: number | null; base_fiscal_id: number | null; pares: ParDeColunas[] };

const oPar = (id: string, contabil = "", fiscal = "", incompleto = false): ParDeColunas => ({ id, contabil, fiscal, incompleto });

const MAPEAMENTO: Definicao<ConfigMapeamento, CamposDoMapeamento> = {
    tipo: oTipo("mapeamento"),
    vazia: { nome: "", base_contabil_id: null, base_fiscal_id: null, pares: [] },
    abrir: ({ nome, base_contabil_id, base_fiscal_id, mapeamentos }) => ({
        nome: nome ?? "",
        base_contabil_id: base_contabil_id ?? null,
        base_fiscal_id: base_fiscal_id ?? null,
        pares: (mapeamentos ?? []).map(({ coluna_contabil: a, coluna_fiscal: b }, i) => oPar(String(i), a ?? "", b ?? "", !a?.trim() || !b?.trim())),
    }),
    paraEnviar: ({ pares, ...campos }) => ({ ...campos, mapeamentos: pares.map((par) => ({ coluna_contabil: par.contabil, coluna_fiscal: par.fiscal })) }),
    ler: getConfigMapeamento,
    criar: createConfigMapeamento,
    mudar: updateConfigMapeamento,
    excluir: deleteConfigMapeamento,
};

const parte = (par: ParDeColunas, qual: "contabil" | "fiscal") => naLinha("pares", par.id, qual);

/** O par que o app achou pelo nome e em que ninguém mexeu. */
const idDoAchado = (coluna: string) => `achado ${coluna}`;
const foiAchado = ({ id, contabil, fiscal }: ParDeColunas) => contabil === fiscal && id === idDoAchado(contabil);

const quantosPares = (n: number) => (n === 1 ? "1 par" : `${n} pares`);

const Mapeamento: FormularioRegra = (props) => {
    const form = useFormulario(MAPEAMENTO, props);
    const { campos, mudar, regra } = form;
    const { pares } = campos;
    const contabil = useLadoDaRegra("a", campos.base_contabil_id);
    const fiscal = useLadoDaRegra("b", campos.base_fiscal_id);
    const novo = props.id == null;
    const prontas = contabil.colunas && fiscal.colunas;

    // No novo, os de mesmo nome entram assim que se sabem as colunas, e de novo a cada troca de base.
    const procurados = useRef("");
    const sugeridos = useRef<string[]>([]);
    const tirados = useRef(new Set<string>());
    useEffect(() => {
        const bases = `${contabil.baseId} ${fiscal.baseId}`;
        if (!novo || !prontas || procurados.current === bases) return;
        procurados.current = bases;
        // O que ela removeu, ou mudou, desde a última vez não se sugere de novo, a não ser que tenha voltado a ser como era.
        const intactos = new Set(pares.filter(foiAchado).map((par) => par.contabil));
        for (const coluna of sugeridos.current) if (!intactos.has(coluna)) tirados.current.add(coluna);
        for (const coluna of intactos) tirados.current.delete(coluna);
        const daPessoa = pares.filter((par) => !foiAchado(par));
        const usadas = new Set([...daPessoa.map((par) => par.contabil), ...tirados.current]);
        const achados = Object.entries(buildMappingState(contabil.colunas, fiscal.colunas)).filter(([a, b]) => b && !usadas.has(a));
        sugeridos.current = achados.map(([a]) => a);
        const ids = new Set(daPessoa.map((par) => par.id));
        mudar({
            pares: [...achados.map(([a, b]) => oPar(ids.has(idDoAchado(a)) ? novaLinha() : idDoAchado(a), a, b!)), ...daPessoa],
        });
    });

    const tipo = MAPEAMENTO.tipo;
    const saida = "Escolha outra ou remova o par.";
    const problemasDoPar = (par: ParDeColunas, i: number): Problema<CamposDoMapeamento>[] => {
        const repetidos = par.contabil && par.fiscal ? pares.filter((outro) => outro.contabil === par.contabil && outro.fiscal) : [];
        const antes = pares.indexOf(repetidos[0]);
        const repetido: Problema<CamposDoMapeamento>[] =
            antes >= 0 && antes < i
                ? [
                      {
                          campo: parte(par, "contabil"),
                          texto: `${contabil.nomeDaColuna(par.contabil)} já está no par ${antes + 1}, e só ele vale. ${saida}`,
                          jaDito: true,
                          por: repetidos.map((outro) => parte(outro, "contabil")),
                      },
                  ]
                : [];
        const daColuna = (qual: "contabil" | "fiscal"): Problema<CamposDoMapeamento>[] => {
            const lado = qual === "contabil" ? contabil : fiscal;
            if (!par.incompleto || par[qual]) return lado.problemasDaColuna<CamposDoMapeamento>(par[qual], parte(par, qual), `base_${qual}_id`, saida);
            const texto = `Este par está sem a coluna ${NOME_DO_LADO[lado.lado]}, e não junta nada. Escolha uma ou remova o par.`;
            return [{ campo: parte(par, qual), texto, jaDito: true }];
        };
        return [...repetido, ...daColuna("contabil"), ...daColuna("fiscal")];
    };
    const problemas: Problema<CamposDoMapeamento>[] = [
        ...contabil.problemas(campos, tipo, "base_contabil_id", []),
        ...fiscal.problemas(campos, tipo, "base_fiscal_id", []),
        ...pares.flatMap(problemasDoPar),
        ...(pares.length === 0 ? [{ campo: "pares" as const, texto: "Um mapeamento precisa de pelo menos um par.", sempre: true }] : []),
    ];

    const semColuna = pares.filter((par) => contabil.naoTem(par.contabil) || fiscal.naoTem(par.fiscal));
    const usadas = new Set(pares.map((par) => par.contabil));
    const todasUsadas = !!contabil.colunas && contabil.colunas.every((c) => usadas.has(c.sqlite_name));
    const adicionar = form.ligar("pares", problemas);

    const mudarPar = (id: string, novos: Partial<ParDeColunas>) => mudar({ pares: pares.map((par) => (par.id === id ? { ...par, ...novos } : par)) });
    const remover = (saem: ParDeColunas[]) => {
        const ficam = pares.filter((par) => !saem.includes(par));
        const lugar = pares.indexOf(saem[0]);
        mudar({ pares: ficam });
        const vizinho = ficam[lugar] ?? ficam.at(-1);
        form.focarDepois(...(vizinho ? [parte(vizinho, "contabil")] : []), "pares");
    };
    const acrescentar = () => {
        const par = oPar(novaLinha());
        mudar({ pares: [...pares, par] });
        form.focarDepois(parte(par, "contabil"));
    };

    const achados = pares.filter(foiAchado).length;
    return (
        <FormularioDaRegra form={form} problemas={problemas} uso={ondeSeUsa(tipo, regra)} aoExcluir={aoExcluirRegra(tipo, regra)}>
            <RegraNoT>
                <LinhaCampo
                    nome="Bases do mapeamento"
                    detalhe="de onde vêm as colunas; vale para qualquer base que as tenha"
                    a={
                        <SeletorBase
                            {...form.ligar("base_contabil_id", problemas)}
                            nome="Base do mapeamento"
                            lado={contabil}
                            aoEscolher={(base_contabil_id) => mudar({ base_contabil_id })}
                        />
                    }
                    b={
                        <SeletorBase
                            {...form.ligar("base_fiscal_id", problemas)}
                            nome="Base do mapeamento"
                            lado={fiscal}
                            aoEscolher={(base_fiscal_id) => mudar({ base_fiscal_id })}
                        />
                    }
                />
                {novo && prontas && (
                    <LinhaCampo
                        nome={achados > 0 ? `${quantosPares(achados)} ${achados === 1 ? "achado" : "achados"} pelo nome` : "Nenhum par achado pelo nome"}
                        detalhe={achados > 0 ? "confira, e mude o que não servir" : "adicione os que quiser"}
                    />
                )}
                {semColuna.length > 1 && (
                    <LinhaCampo
                        nome={`${quantosPares(semColuna.length)} sem coluna nestas bases`}
                        detalhe={<Acao onClick={() => remover(semColuna)}>Remover os {semColuna.length}</Acao>}
                    />
                )}
                {pares.map((par, i) => (
                    <LinhaCampo
                        key={par.id}
                        nome="é a mesma que"
                        detalhe={
                            <Acao
                                aria-label={`Remover o par ${i + 1}`}
                                className="font-normal text-muted-foreground hover:text-foreground"
                                onClick={() => remover([par])}
                            >
                                Remover
                            </Acao>
                        }
                        a={
                            <SeletorColuna
                                {...form.ligar(parte(par, "contabil"), problemas)}
                                nome={`Par ${i + 1}`}
                                lado={contabil}
                                valor={par.contabil}
                                fora={usadas}
                                aoEscolher={(coluna) => mudarPar(par.id, { contabil: coluna })}
                            />
                        }
                        b={
                            <SeletorColuna
                                {...form.ligar(parte(par, "fiscal"), problemas)}
                                nome={`Par ${i + 1}`}
                                lado={fiscal}
                                valor={par.fiscal}
                                aoEscolher={(coluna) => mudarPar(par.id, { fiscal: coluna })}
                            />
                        }
                    />
                ))}
                <LinhaCampo
                    a={
                        !prontas ? (
                            <LadoSemUso>
                                {contabil.baseId == null || fiscal.baseId == null
                                    ? "Escolha as duas bases para juntar as colunas"
                                    : "Para adicionar um par, é preciso ter as colunas das duas bases"}
                            </LadoSemUso>
                        ) : todasUsadas ? (
                            <LadoSemUso>Todas as colunas contábeis já têm par</LadoSemUso>
                        ) : (
                            <>
                                <Acao
                                    ref={adicionar.refCampo}
                                    className="-ml-1"
                                    aria-describedby={adicionar.erro ? "sem-par" : undefined}
                                    onClick={acrescentar}
                                >
                                    Adicionar par
                                </Acao>
                                {adicionar.erro && (
                                    <p id="sem-par" className="mt-1 text-[13px]">
                                        {adicionar.erro}
                                    </p>
                                )}
                            </>
                        )
                    }
                    b={
                        <>
                            <LadoSemUso>Chaves e valor já entram sozinhos, e não se separam aqui.</LadoSemUso>
                            <div className="mt-2">
                                <LadoSemUso>
                                    Colunas de mesmo nome ficam juntas mesmo sem o par. Para separar, junte a contábil com outra fiscal.
                                </LadoSemUso>
                            </div>
                        </>
                    }
                />
            </RegraNoT>
        </FormularioDaRegra>
    );
};

export default Mapeamento;
