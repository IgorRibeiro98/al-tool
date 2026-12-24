import { useId, type ComponentProps, type ReactNode } from "react";
import { CampoDeEscolha } from "@/components/razonete/CampoDeEscolha";
import type { Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { Acao, Aviso, LadoSemUso, LinhaCampo } from "./CamposDaRegra";
import { colunasDesiguais, type Chave, type Par } from "./chavesDaRegra";
import { NOME_DO_LADO, type LadoDaRegra } from "./useLadoDaRegra";

type FichasProps = { rotulo: string; lado: LadoDaRegra; colunas: string[] };

/** As colunas de um lado da chave, na ordem em que se juntam. A que a base não tem leva o traço do erro. */
function Fichas({ rotulo, lado, colunas }: FichasProps) {
    const semTitulo = colunas.find((c) => lado.tituloDaColuna(c) == null);
    if (semTitulo) return <LadoSemUso>{lado.nomeDaColuna(semTitulo)}</LadoSemUso>;
    if (colunas.length === 0) return null;
    const faltam = lado.faltam(colunas);
    return (
        <ul aria-label={rotulo} className="flex flex-wrap gap-[5px]">
            {colunas.map((c, i) => (
                <li
                    key={i}
                    className={cn("rounded bg-muted px-[7px] text-[13px] font-semibold leading-5 [overflow-wrap:anywhere]", faltam.includes(c) && "ring-1 ring-inset ring-marca-erro")}
                >
                    {lado.tituloDaColuna(c)}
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
    acoes: ReactNode;
};

/** Uma chave da regra: o nome do par na espinha e, de cada lado, as colunas que se comparam. */
export function LinhaDaChave({ chave, lugar, lados, opcoes, chegando, refCampo, ditos, aoEscolher, acoes }: LinhaDaChaveProps) {
    const id = useId();
    const { linha, nome, colunas } = chave;
    const doLado = (lado: Lado) => ditos.find((d) => d.lado === lado)?.texto;
    const lado = (qual: Lado) => (
        <>
            <Fichas rotulo={`Colunas da ${lugar}ª chave, ${NOME_DO_LADO[qual]}`} lado={lados[qual]} colunas={colunas[qual]} />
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
    lugar: number;
    quantas: number;
    refDe: (acao: "subir" | "descer") => (elemento: HTMLElement | null) => void;
    aoMover: (passo: -1 | 1) => void;
    aoRemover: () => void;
};

/** Mudar a prioridade ou tirar a chave. A única da regra não tem nenhuma das duas coisas a fazer. */
export function AcoesDaLinha({ lugar, quantas, refDe, aoMover, aoRemover }: AcoesDaLinhaProps) {
    if (quantas === 1) return null;
    const nome = `a ${lugar}ª chave`;
    const classe = "font-normal text-muted-foreground hover:text-foreground";
    return (
        <div className="flex flex-wrap justify-center gap-x-1 text-[13px]">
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
            <Acao aria-label={`Remover ${nome}`} className={classe} onClick={aoRemover}>
                Remover
            </Acao>
        </div>
    );
}
