import { useId, type ComponentProps, type ReactNode } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import { ficha } from "@/components/razonete/estilo";
import { NOME_DO_LADO, type Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { Acao, Aviso, LadoSemUso, LinhaCampo } from "./CamposDaRegra";
import { OutrosNomes } from "./OutrosNomes";
import { nomesDaColuna } from "./textos";
import { colunasDesiguais, type Chave, type Par } from "./chavesDaRegra";
import type { LadoDaRegra } from "./useLadoDaRegra";

/** `numeradas`: com muitas, é o número que diz qual se compara com qual. */
type FichasProps = {
    rotulo: string;
    lado: LadoDaRegra;
    colunas: string[];
    numeradas?: boolean;
    /** Os que a dona destas colunas guarda. */
    outrosNomes?: OutroNome[];
    /** Leva o foco ao campo destas colunas. */
    focarCampo: () => void;
    focarBase?: () => void;
};

/** As colunas de um lado da chave, na ordem em que se juntam. */
export function Fichas({ rotulo, lado, colunas, numeradas, outrosNomes, focarCampo, focarBase }: FichasProps) {
    const semTitulo = colunas.find((c) => lado.tituloDaColuna(c) == null);
    if (semTitulo) return <LadoSemUso>{lado.nomeDaColuna(semTitulo)}</LadoSemUso>;
    if (colunas.length === 0) return null;
    const faltam = lado.faltam(colunas);
    return (
        <ul aria-label={rotulo} className="flex flex-wrap gap-[5px]">
            {colunas.map((c, i) => (
                // Com outros nomes, a linha é só dela: o que está embaixo não pode parecer de outra.
                <li key={i} className={cn(nomesDaColuna(outrosNomes, lado.lado, c).length > 0 && "w-full")}>
                    <p className={cn("w-fit", ficha(faltam.includes(c)))}>
                        {numeradas && <span className="font-normal">{i + 1}ª </span>}
                        {lado.tituloDaColuna(c)}
                    </p>
                    <OutrosNomes nomes={outrosNomes} lado={lado} coluna={c} focarCampo={focarCampo} focarBase={focarBase} />
                </li>
            ))}
        </ul>
    );
}

/** Para escolher um par: as colunas dos dois lados, como na conta. */
export function ColunasDoPar({ par, contabil, fiscal }: { par: Par; contabil: LadoDaRegra; fiscal: LadoDaRegra }) {
    const nomes = (lado: LadoDaRegra, colunas: string[] = []) => {
        const semTitulo = colunas.find((c) => lado.tituloDaColuna(c) == null);
        return semTitulo ? lado.nomeDaColuna(semTitulo) : colunas.map(lado.nomeDaColuna).join(", ") || "sem colunas";
    };
    return (
        <span className="mt-0.5 grid grid-cols-2 text-[13px] leading-5">
            <span className="pr-3">
                <span className="sr-only">Contábil: </span>
                {nomes(contabil, par.contabil_key?.columns)}{" "}
            </span>
            <span className="border-l-2 border-foreground pl-3">
                <span className="sr-only">Fiscal: </span>
                {nomes(fiscal, par.fiscal_key?.columns)}
            </span>
        </span>
    );
}

type LinhaDaChaveProps = {
    chave: Chave;
    /** A partir de 1. */
    lugar: number;
    lados: Record<Lado, LadoDaRegra>;
    opcoes: ComponentProps<typeof CampoDeEscolha>["opcoes"];
    chegando: boolean;
    refCampo: (elemento: HTMLElement | null) => void;
    /** `lado`: o que é de um lado só aparece nele. */
    ditos: Array<{ texto: string; lado?: Lado }>;
    aoEscolher: (par: number) => void;
    /** Os da regra. Os das chaves cadastradas se veem nelas. */
    outrosNomes?: OutroNome[];
    focarCampo: () => void;
    focarBase: (lado: Lado) => void;
    acoes: ReactNode;
};

/** Uma chave da regra: o nome do par na espinha e, de cada lado, as colunas que se comparam. */
export function LinhaDaChave({ chave, lugar, lados, opcoes, chegando, refCampo, ditos, aoEscolher, outrosNomes, focarCampo, focarBase, acoes }: LinhaDaChaveProps) {
    const id = useId();
    const { linha, nome, colunas } = chave;
    const doLado = (lado: Lado) => ditos.find((d) => d.lado === lado)?.texto;
    const temNomes = (qual: Lado) => chave.daRegra[qual].some((c) => nomesDaColuna(outrosNomes, qual, c).length > 0);
    const lado = (qual: Lado) => (
        <>
            <Fichas
                rotulo={`Colunas da ${lugar}ª chave, ${NOME_DO_LADO[qual]}`}
                lado={lados[qual]}
                // As da contábil só aparecem no lado fiscal se há nomes delas para ver.
                colunas={temNomes(qual) ? chave.daRegra[qual] : colunas[qual]}
                outrosNomes={temNomes(qual) ? outrosNomes : undefined}
                focarCampo={focarCampo}
                focarBase={() => focarBase(qual)}
            />
            {doLado(qual) && (
                <p id={`${id}-${qual}`} className="mt-1.5 text-[13px] leading-5 [overflow-wrap:anywhere]">
                    {doLado(qual)}
                </p>
            )}
        </>
    );
    const desiguais = colunasDesiguais(chave);
    const separadas = linha.mode === "separate" && !!nome && !chave.excluida && !!linha.contabil_key_id;
    return (
        <LinhaCampo
            nome={`${lugar}ª chave`}
            a={lado("a")}
            b={lado("b")}
            detalhe={
                <div className="text-foreground">
                    <CampoDeEscolha
                        comoElo
                        rotuloNaEspinha
                        rotulo={`${lugar}ª chave`}
                        className="text-sm"
                        valor={linha.keys_pair_id ? String(linha.keys_pair_id) : nome && "sem par"}
                        opcoes={opcoes}
                        aoEscolher={(par) => aoEscolher(Number(par))}
                        convite={chegando ? "Carregando" : "Escolher chave"}
                        sumiu={nome}
                        desabilitado={opcoes.length === 0}
                        refCampo={refCampo}
                        recado={desiguais ? <Aviso>{desiguais}</Aviso> : separadas && "São duas chaves separadas. Ficam como estão até você escolher outra."}
                        erro={ditos.find((d) => !d.lado)?.texto}
                        erradoPor={(["a", "b"] as const).filter(doLado).map((qual) => `${id}-${qual}`).join(" ")}
                    />
                    {acoes}
                </div>
            }
        />
    );
}

type AcoesDaLinhaProps = {
    /** "a 2ª chave", no nome de cada botão. */
    oQue: string;
    lugar: number;
    quantas: number;
    refDe: (acao: "subir" | "descer" | "remover") => (elemento: HTMLElement | null) => void;
    aoMover: (passo: -1 | 1) => void;
    aoRemover: () => void;
    className?: string;
};

/** Mudar de lugar ou tirar uma linha da lista. */
export function AcoesDaLinha({ oQue: nome, lugar, quantas, refDe, aoMover, aoRemover, className }: AcoesDaLinhaProps) {
    const classe = "font-normal text-muted-foreground hover:text-foreground";
    return (
        <div className={cn("flex flex-wrap gap-x-1 text-[13px]", className)}>
            {lugar > 1 && (
                <Acao ref={refDe("subir")} aria-label={`Subir ${nome}`} className={classe} onClick={() => aoMover(-1)}>
                    Subir
                </Acao>
            )}
            {lugar < quantas && (
                <Acao ref={refDe("descer")} aria-label={`Descer ${nome}`} className={classe} onClick={() => aoMover(1)}>
                    Descer
                </Acao>
            )}
            <Acao ref={refDe("remover")} aria-label={`Remover ${nome}`} className={classe} onClick={aoRemover}>
                Remover
            </Acao>
        </div>
    );
}
