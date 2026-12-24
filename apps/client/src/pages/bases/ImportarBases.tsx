import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { useBasesQuery } from "@/hooks/useBases";
import { useSoltoFora } from "@/hooks/useSoltoFora";
import { pegarArquivos } from "@/lib/arquivosPendentes";
import { LADOS, TIPO_DO_LADO, type Lado } from "@/lib/bases";
import { ArquivoParaImportar } from "./ArquivoParaImportar";
import { ilegiveis } from "./ilegiveis";
import { doLado, importacao, NOME_DO_LADO, outroLado, VAZIA } from "./importacao";
import { LadoDaImportacao } from "./LadoDaImportacao";
import { idDoItem, problemasDe, temProblema, type Escrito } from "./paraImportar";
import { RodapeDaImportacao } from "./RodapeDaImportacao";
import { useEnvioDeBases } from "./useEnvioDeBases";

const ladoDoTipo = (tipo: string | null) => LADOS.find((l) => TIPO_DO_LADO[l] === tipo);

/** Guarda o que só dá para fazer com a mudança já na tela, como levar o foco a um campo que ela mostra. */
function useDepoisDeMudar() {
    const tarefa = useRef<(() => void) | null>(null);
    useLayoutEffect(() => {
        const agora = tarefa.current;
        tarefa.current = null;
        agora?.();
    });
    return useCallback((nova: () => void) => {
        tarefa.current = nova;
    }, []);
}

/** O T como lugar de soltar arquivos: o lado em que cada um cai diz se a base é contábil ou fiscal. */
export default function ImportarBases() {
    const [url] = useSearchParams();
    const { key } = useLocation();
    const navegar = useNavigate();
    const idDaFrase = useId();
    const { data: bases } = useBasesQuery();
    useSoltoFora();

    const ladoPedido = ladoDoTipo(url.get("lado"));
    const periodo = url.get("periodo")?.trim() ?? "";
    // Sem dizer o lado, o endereço fala dos dois.
    const pedido = useMemo(() => ({ a: ladoPedido === "b" ? "" : periodo, b: ladoPedido === "a" ? "" : periodo }), [ladoPedido, periodo]);

    const [{ itens, fora, recusa, proximo }, agir] = useReducer(importacao, VAZIA);
    const depois = useDepoisDeMudar();
    const formulario = useRef<HTMLFormElement>(null);
    const botaoImportar = useRef<HTMLButtonElement>(null);
    const areas = useRef<Record<Lado, HTMLButtonElement | null>>({ a: null, b: null });

    const { enviando, enviar } = useEnvioDeBases(({ mensagem, ids }) => {
        agir({ tipo: "recusar", mensagem, ids });
        if (ids) depois(() => document.getElementById(idDoItem(ids[0]))?.focus());
    });

    // Num efeito, e não no estado inicial: eles são entregues uma vez, e o StrictMode calcula o estado inicial duas.
    useEffect(() => {
        const soltos = pegarArquivos();
        if (soltos) agir({ tipo: "soltar", lado: ladoDoTipo(soltos.lado)!, arquivos: soltos.arquivos, pedido });
    }, [pedido]);

    const chegando = useRef<Promise<void> | null>(null);
    const soltar = (lado: Lado, arquivos: File[]) => {
        const receber = (perdidos: File[]) => {
            agir({ tipo: "soltar", lado, arquivos, pedido, ilegiveis: perdidos });
            const trocados = itens.filter((i) => perdidos.includes(i.arquivo)).map((i) => i.id);
            // O primeiro por último: se não couberem todos, é ele que fica à vista.
            depois(() =>
                [proximo + arquivos.length - 1, proximo, ...trocados].forEach((id) => document.getElementById(idDoItem(id))?.scrollIntoView({ block: "nearest" })),
            );
        };
        const deMesmoNome = doLado(itens, lado).filter((i) => arquivos.some((a) => a.name === i.arquivo.name));
        if (deMesmoNome.length === 0) return receber([]);
        const chegada = Promise.all([ilegiveis(deMesmoNome.map((i) => i.arquivo)), chegando.current]).then(([perdidos]) => {
            if (chegando.current === chegada) chegando.current = null;
            flushSync(() => receber(perdidos)); // quem espera por eles precisa da tela já com eles
        });
        chegando.current = chegada;
    };

    // Estáveis, para o `memo` de cada arquivo valer.
    const escrever = useCallback((id: number, campos: Escrito) => agir({ tipo: "escrever", id, campos }), []);
    const passar = useCallback(
        (id: number) => {
            agir({ tipo: "passar", id, pedido });
            depois(() => document.getElementById(idDoItem(id))?.querySelector<HTMLElement>("[data-passar]")?.focus());
        },
        [pedido, depois],
    );
    const tirar = useCallback(
        (id: number, lado: Lado) => {
            const seguinte = document.getElementById(idDoItem(id))?.nextElementSibling;
            agir({ tipo: "tirar", id });
            depois(() => (seguinte?.querySelector<HTMLElement>("[data-tirar]") ?? areas.current[lado])?.focus());
        },
        [depois],
    );

    const incompletos = itens.filter((i) => temProblema(problemasDe(i, bases))).length;
    const importar = (e: FormEvent) => {
        e.preventDefault();
        if (enviando) return;
        // Os que acabaram de ser soltos vão junto.
        if (chegando.current) return void chegando.current.then(() => formulario.current?.requestSubmit());
        if (itens.length === 0) return areas.current[ladoPedido ?? "a"]?.focus();
        agir({ tipo: "conferir", bases });
        if (incompletos > 0) return depois(() => formulario.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
        // Durante o envio os campos ficam travados, e o que tinha o foco o perderia.
        botaoImportar.current?.focus();
        void enviar(LADOS.flatMap((lado) => doLado(itens, lado)));
    };

    return (
        // Cada metade rola sozinha; se a janela for baixa demais para isso, rola a página, com o rodapé preso nela.
        <div className="flex h-full min-h-[420px] flex-col">
            <CabecalhoPagina titulo="Importar bases" apoio="O lado em que você solta o arquivo define o tipo da base." />
            <form ref={formulario} noValidate onSubmit={importar} className="flex min-h-0 flex-1 flex-col text-sm">
                <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(0,1fr)]">
                    {LADOS.map((lado) => (
                        <LadoDaImportacao
                            key={lado}
                            lado={lado}
                            fora={fora[lado]}
                            travado={enviando}
                            refArea={(area) => {
                                areas.current[lado] = area;
                            }}
                            explicadaPor={itens.length === 0 ? idDaFrase : undefined}
                            aoSoltar={(arquivos) => soltar(lado, arquivos)}
                            aoDispensar={() => {
                                agir({ tipo: "dispensar", lado });
                                areas.current[lado]?.focus();
                            }}
                        >
                            {doLado(itens, lado).map((item) => (
                                <ArquivoParaImportar
                                    key={item.id}
                                    item={item}
                                    bases={bases}
                                    pedido={pedido[lado]}
                                    la={NOME_DO_LADO[outroLado(lado)]}
                                    aoEscrever={escrever}
                                    aoPassar={passar}
                                    aoTirar={tirar}
                                />
                            ))}
                        </LadoDaImportacao>
                    ))}
                </div>
                <RodapeDaImportacao
                    idDaFrase={idDaFrase}
                    total={itens.length}
                    incompletos={incompletos}
                    recusa={recusa}
                    enviando={enviando}
                    refImportar={botaoImportar}
                    // `default` é a primeira página do histórico: não há para onde voltar.
                    aoCancelar={() => (key === "default" ? navegar("/bases") : navegar(-1))}
                />
            </form>
        </div>
    );
}
