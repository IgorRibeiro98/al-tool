import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ficha } from "@/components/razonete/estilo";
import { NOME_DO_LADO, outroLado, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { Acao, Aviso, LadoSemUso } from "./CamposDaRegra";
import { ladoCerto, type ChaveDoLado } from "./chavesCadastradas";
import { AcoesDaLinha, Fichas } from "./LinhaDaChave";
import { OutrosNomes } from "./OutrosNomes";
import { PainelDeColunas } from "./PainelDeColunas";
import { algunsNomes } from "./textos";
import type { LadoDaChave } from "./useLadoDaChave";

export type Coluna = { id: string; coluna: string };
type Ref = (elemento: HTMLElement | null) => void;

/** Um lado da chave na tela: o que há nele e o que se pode fazer. */
export type LadoNaTela = {
    l: Lado;
    lado: LadoDaChave;
    /** O lado não existe, e ninguém pediu para completar. */
    falta: boolean;
    /** Foi a pessoa que pediu para completar: ela pode desistir. */
    faltava: boolean;
    /** A lista para escolher as colunas está à vista. */
    aberto: boolean;
    /** "": todos. */
    subtipo: string;
    /** Os cadastrados, se já chegaram. */
    subtipos?: BaseSubtype[];
    ligadoAoSubtipo: { refCampo: Ref; erro?: string };
    colunas: Coluna[];
    /** Quantas linhas o T tem: as do lado com mais colunas. */
    linhas: number;
    erro?: string;
    idDoErro: string;
    /** A chave deste lado, quando ela é do tipo do outro. */
    trocada?: ChaveDoLado;
    /** Os que a chave deste lado guarda. */
    outrosNomes?: OutroNome[];
    /** As outras chaves que também usam a deste lado. */
    deQuem: string[];
    tituloDa: (coluna: string) => string;
    /** O painel ou, fechado, o botão que o abre. */
    refColunas: Ref;
    focarColunas: () => void;
    refDaAcao: (coluna: Coluna, qual: string) => Ref;
    aoEscolherSubtipo: (subtipo: string) => void;
    aoAbrir: (aberto: boolean) => void;
    aoCompletar: (sim: boolean) => void;
    aoMarcar: (coluna: string, marcada: boolean) => void;
    aoMover: (i: number, passo: -1 | 1) => void;
    aoRemover: (i: number) => void;
};

export function ValePara({ l, falta, subtipo, subtipos, ligadoAoSubtipo, aoEscolherSubtipo }: LadoNaTela) {
    if (falta) return null;
    const existe = !subtipos || !subtipo || subtipos.some((s) => s.name === subtipo);
    return (
        <CampoDeEscolha
            {...ligadoAoSubtipo}
            rotuloNaEspinha
            rotulo={`Vale para, ${NOME_DO_LADO[l]}`}
            valor={subtipo}
            nenhum="Todos os subtipos"
            opcoes={(subtipos ?? []).map(({ name }) => ({ valor: name, texto: name }))}
            sumiu={subtipo}
            aoEscolher={aoEscolherSubtipo}
            recado={!existe && "Este subtipo foi excluído. Vale para as bases que ainda têm esse nome."}
        />
    );
}

const Erro = ({ erro, idDoErro }: LadoNaTela) =>
    erro ? (
        <p id={idDoErro} className="my-1.5 text-[13px] [overflow-wrap:anywhere]">
            {erro}
        </p>
    ) : null;

/** O que mais há a dizer das colunas, com a lista aberta ou fechada. */
const Recados = ({ l, trocada, deQuem }: LadoNaTela) => (
    <div className="text-[13px] [overflow-wrap:anywhere]">
        {trocada && (
            <p className="mt-1.5">
                <Aviso>
                    Este lado aponta para uma chave {ladoCerto(trocada, outroLado(l)) ? NOME_DO_LADO[outroLado(l)] : "sem lado"}. Ela funciona assim. Se você mudar este
                    lado, uma {NOME_DO_LADO[l]} entra no lugar.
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

const OQueFalta = ({ l }: LadoNaTela) => <p>Falta o lado {NOME_DO_LADO[l]}. Só com os dois lados a chave pode ser escolhida numa regra.</p>;

/** Com a lista fechada, é ele que recebe o foco quando há algo errado nas colunas. */
function BotaoDasColunas({ l, falta, colunas, erro, idDoErro, refColunas, aoAbrir, aoCompletar }: LadoNaTela) {
    const texto = falta ? "Completar" : colunas.length > 0 ? "Mudar colunas" : "Escolher colunas";
    return (
        <Acao
            ref={refColunas}
            aria-label={falta ? `Completar o lado ${NOME_DO_LADO[l]}` : `${texto}, ${NOME_DO_LADO[l]}`}
            aria-describedby={erro && idDoErro}
            className="-ml-1 mt-1.5"
            onClick={() => (falta ? aoCompletar(true) : aoAbrir(true))}
        >
            {texto}
        </Acao>
    );
}

/** As colunas em etiquetas, quando nenhum lado está com a lista aberta. */
export function ColunasEscolhidas(props: LadoNaTela) {
    const { l, lado, falta, colunas, linhas, outrosNomes, focarColunas } = props;
    return (
        <>
            {falta ? (
                <OQueFalta {...props} />
            ) : colunas.length === 0 ? (
                <LadoSemUso>Nenhuma coluna escolhida</LadoSemUso>
            ) : (
                <Fichas
                    numeradas={linhas > 2}
                    rotulo={`Colunas, ${NOME_DO_LADO[l]}`}
                    lado={lado}
                    colunas={colunas.map((c) => c.coluna)}
                    outrosNomes={outrosNomes}
                    focarCampo={focarColunas}
                />
            )}
            <Erro {...props} />
            <Recados {...props} />
            <BotaoDasColunas {...props} />
        </>
    );
}

/** A lista de onde se escolhem as colunas ou, neste lado fechado, o botão que a abre. */
export function EscolhaDasColunas(props: LadoNaTela) {
    const { l, lado, falta, faltava, aberto, subtipo, colunas, erro, idDoErro, refColunas, aoMarcar, aoAbrir, aoCompletar } = props;
    if (!aberto || falta) {
        return (
            <>
                {falta && <OQueFalta {...props} />}
                <Erro {...props} />
                <Recados {...props} />
                <BotaoDasColunas {...props} />
            </>
        );
    }
    return (
        <>
            {/* Em cima: embaixo de uma lista comprida, ninguém o veria. */}
            <Erro {...props} />
            <PainelDeColunas
                lado={lado}
                subtipo={subtipo}
                escolhidas={colunas.map((c) => c.coluna)}
                aoMarcar={aoMarcar}
                refPainel={refColunas}
                erradoPor={erro && idDoErro}
            >
                <Acao aria-label={`Pronto, ${NOME_DO_LADO[l]}`} className="-ml-1" onClick={() => aoAbrir(false)}>
                    Pronto
                </Acao>
                {faltava && <Acao onClick={() => aoCompletar(false)}>Deixar sem o lado {NOME_DO_LADO[l]}</Acao>}
            </PainelDeColunas>
            <Recados {...props} />
        </>
    );
}

/** A coluna que este lado tem numa linha do T, ao lado da que se compara com ela. */
export function ColunaNaLinha({ i, ...props }: LadoNaTela & { i: number }) {
    const { l, lado, falta, aberto, colunas, linhas, tituloDa, outrosNomes, focarColunas, refDaAcao, aoMover, aoRemover } = props;
    const atual = colunas[i];
    const oQue = `${i + 1}ª coluna`;
    if (falta) return null;
    if (!atual) return <LadoSemUso>{linhas === 0 ? "Nenhuma coluna escolhida" : `Falta a ${oQue}`}</LadoSemUso>;
    return (
        <>
            <div className="flex flex-wrap items-center gap-x-3">
                <p className={cn("my-1", ficha(lado.faltam([atual.coluna]).length > 0))}>
                    <span className="sr-only">
                        {oQue} {NOME_DO_LADO[l]}:{" "}
                    </span>
                    {tituloDa(atual.coluna)}
                </p>
                {aberto && (
                    <AcoesDaLinha
                        oQue={`a ${oQue} ${NOME_DO_LADO[l]}`}
                        lugar={i + 1}
                        quantas={colunas.length}
                        refDe={(qual) => refDaAcao(atual, qual)}
                        aoMover={(passo) => aoMover(i, passo)}
                        aoRemover={() => aoRemover(i)}
                        className="-ml-1"
                    />
                )}
            </div>
            <OutrosNomes nomes={outrosNomes} lado={lado} coluna={atual.coluna} focarCampo={focarColunas} />
        </>
    );
}
