import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { livreParaAtalho } from "@/lib/teclado";
import { cn } from "@/lib/utils";
import { PODE_SER_ANTIGO } from "./celulas";

/** O que a linha de dados recebe da grade. */
export type Selecao = { id: string; "aria-rowindex": number; "aria-selected": boolean; onClick: () => void; className: string };

export type GradeProps = {
    rotulo: string;
    /** Muda quando as linhas passam a ser outras: a rolagem volta ao topo. */
    lista: string;
    quantas: number;
    /** Quantas notas a lista tem em todas as páginas, e quantas vêm antes da primeira desta. */
    total: number;
    antes: number;
    /** Quantas linhas o cabeçalho tem. Elas dizem o próprio `aria-rowindex`. */
    titulos: number;
    indice: number;
    aoSelecionar: (indice: number) => void;
    /** As linhas na tela ainda são as do pedido anterior. */
    atualizando: boolean;
    cabecalho: ReactNode;
    linha: (indice: number, selecao: Selecao) => ReactNode;
    /** A linha que entra quando não há nenhuma nota. */
    vazio: ReactNode;
    /** Preenche até o rodapé quando sobram poucas linhas. */
    fundo?: ReactNode;
    rodape: (linha: { "aria-rowindex": number }) => ReactNode;
};

const ALTURA_DA_LINHA = 32;

const LINHA = cn(
    "group/linha shrink-0 cursor-default hover:bg-muted/60 aria-selected:bg-primary/[.14]",
    "group-focus-visible/grade:aria-selected:outline group-focus-visible/grade:aria-selected:outline-2",
    "group-focus-visible/grade:aria-selected:-outline-offset-2 group-focus-visible/grade:aria-selected:outline-foreground",
);

// A mesma folga para a barra de rolagem nas três partes, para as colunas ficarem alinhadas. Ela sai da margem da
// tela (`-mr-2.5` na grade), e não da tabela.
const FOLGA = "[scrollbar-gutter:stable] [scrollbar-width:thin]";

/**
 * A moldura das tabelas do resultado: cabeçalho e rodapé presos, linhas rolando no meio, e uma nota selecionada.
 * As teclas de andar valem na página toda, menos em campo, menu e diálogo, e trazem o foco para cá. O foco fica
 * na grade, e quem o mostra é a linha selecionada.
 */
export function Grade(props: GradeProps) {
    const { rotulo, lista, quantas, total, antes, titulos, indice, aoSelecionar } = props;
    const { atualizando, cabecalho, linha, vazio, fundo, rodape } = props;
    const grade = useRef<HTMLDivElement>(null);
    const rolagem = useRef<HTMLDivElement>(null);
    const id = useId();

    useLayoutEffect(() => {
        rolagem.current!.scrollTop = 0;
        // Na volta a uma lista, a nota selecionada é a de antes, que pode não ser das primeiras.
        rolagem.current!.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    }, [lista]);

    useEffect(() => {
        const aoTeclar = (e: KeyboardEvent) => {
            if (quantas === 0 || e.shiftKey) return;
            if (!livreParaAtalho(e)) {
                // Da busca, a seta para baixo desce para o que ela achou.
                const daBusca = e.key === "ArrowDown" && (e.target as Element).matches?.("input[type=search]");
                if (!daBusca || e.defaultPrevented) return;
                e.preventDefault();
                grade.current!.focus({ preventScroll: true });
                return;
            }
            const pagina = Math.max(1, Math.floor(rolagem.current!.clientHeight / ALTURA_DA_LINHA) - 1);
            const passo = {
                ArrowDown: 1,
                ArrowUp: -1,
                PageDown: pagina,
                PageUp: -pagina,
                Home: -quantas,
                End: quantas,
            }[e.key];
            if (!passo) return;
            e.preventDefault();
            const destino = Math.min(quantas - 1, Math.max(0, indice + passo));
            grade.current!.focus({ preventScroll: true });
            aoSelecionar(destino);
            rolagem.current!.querySelectorAll("[aria-selected]")[destino]?.scrollIntoView({ block: "nearest" });
        };
        document.addEventListener("keydown", aoTeclar);
        return () => document.removeEventListener("keydown", aoTeclar);
    }, [quantas, indice, aoSelecionar]);

    // O mouse põe o foco na parte que rola, e é na grade que o leitor de tela procura a nota selecionada. A troca
    // espera o botão subir, onde quer que seja: com ele apertado, mudar o foco cancela a seleção de texto.
    useEffect(() => {
        const aoSoltar = () => {
            if (document.activeElement === rolagem.current) grade.current!.focus({ preventScroll: true });
        };
        document.addEventListener("mouseup", aoSoltar);
        document.addEventListener("dragend", aoSoltar); // arrastar texto já selecionado acaba sem `mouseup`
        return () => {
            document.removeEventListener("mouseup", aoSoltar);
            document.removeEventListener("dragend", aoSoltar);
        };
    }, []);

    const idDaLinha = (i: number) => `${id}-${i}`;
    // Sem nota nenhuma, a linha que diz isso conta no lugar delas.
    const ultimaLinha = titulos + Math.max(1, total) + 1;
    const antigo = atualizando || undefined;
    return (
        <div
            ref={grade}
            role="grid"
            aria-label={rotulo}
            aria-busy={antigo}
            aria-rowcount={ultimaLinha}
            aria-activedescendant={quantas > 0 ? idDaLinha(indice) : undefined}
            tabIndex={quantas > 0 ? 0 : -1}
            className="group/grade -mr-2.5 flex min-h-0 flex-1 flex-col outline-none"
        >
            <div role="rowgroup" className={cn("shrink-0 overflow-hidden", FOLGA)}>
                {cabecalho}
            </div>
            <div
                ref={rolagem}
                role="rowgroup"
                tabIndex={-1} // o Chromium põe no Tab tudo o que rola; aqui quem rola são as teclas da grade
                data-antigo={antigo}
                className={cn(
                    "flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-color:hsl(var(--linha))_transparent]",
                    FOLGA,
                    PODE_SER_ANTIGO,
                )}
            >
                {quantas === 0 && vazio}
                {Array.from({ length: quantas }, (_, i) =>
                    linha(i, {
                        id: idDaLinha(i),
                        "aria-rowindex": titulos + antes + i + 1,
                        "aria-selected": i === indice,
                        onClick: () => aoSelecionar(i),
                        className: LINHA,
                    }),
                )}
                {fundo}
            </div>
            <div role="rowgroup" data-antigo={antigo} className={cn("shrink-0 overflow-hidden", FOLGA, PODE_SER_ANTIGO)}>
                {rodape({ "aria-rowindex": ultimaLinha })}
            </div>
        </div>
    );
}
