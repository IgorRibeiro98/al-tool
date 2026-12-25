import type { QueryKey } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { explicarFalha, mensagemDoErro, naoExiste } from "@/hooks/useNotas";
import type { Lado } from "@/lib/bases";
import { semEnvelope } from "@/lib/envelope";
import type { Gravada, Tipo } from "./tipos";
import { useMudarLista, useRegrasDoTipo } from "./useRegras";

type Valor = string | number | boolean | null | undefined;
/** Uma linha de uma lista, como uma chave da regra. O `id` é só da tela: diz qual é ela quando a ordem muda. */
export type Linha = { id: string } & Record<string, Valor>;
export type Campos = { nome: string } & Record<string, Valor | Linha[]>;
export type NomeDoCampo<C> = keyof C & string;
/** Um campo, ou uma parte de uma linha dele: ver `naLinha`. */
export type Onde<C> = NomeDoCampo<C> | `${NomeDoCampo<C>}/${string}/${string}`;

/** O endereço de uma parte de uma linha, para o foco e para o erro dela: `naLinha("chaves", linha.id, "keys_pair_id")`. */
export const naLinha = <K extends string>(campo: K, linha: string, parte: string) => `${campo}/${linha}/${parte}` as const;

let criadas = 0;
/** O `id` de uma linha criada na tela. As que vêm do banco usam a posição delas. */
export const novaLinha = () => `nova-${++criadas}`;

/** Como um tipo de regra vai do banco para a tela, e volta. */
export type Definicao<R extends Gravada, C extends Campos> = {
    tipo: Tipo;
    /** A regra nova. */
    vazia: C;
    abrir: (regra: R) => C;
    /** O corpo do pedido. `gravada`: a regra como está no banco, para o que a tela não mostra. `escolha`: o que a pessoa respondeu antes de salvar. */
    paraEnviar: (campos: C, gravada?: R, escolha?: unknown) => unknown;
    ler: (id: number) => Promise<{ data: unknown }>;
    criar: (corpo: unknown) => Promise<{ data: unknown }>;
    mudar: (id: number, corpo: unknown) => Promise<{ data: unknown }>;
    excluir: (id: number) => Promise<unknown>;
    /** O que mais mostra o que está nesta regra, além da lista dela. */
    tambem?: QueryKey[];
    /** O campo de que o app fala quando responde 409. Sem isto, a recusa é da regra inteira. */
    campoDoConflito?: Onde<C>;
};

export type Problema<C> = {
    campo: Onde<C>;
    texto: string;
    /** Dito assim que acontece. Sem isto, só depois de tentar salvar. */
    jaDito?: boolean;
    /** Outros campos que, mudados, trazem este problema. */
    por?: Onde<C>[];
    /** Impede de salvar mesmo que a regra já fosse assim: o app a recusaria. */
    sempre?: boolean;
    /** Numa linha com os dois lados, em qual deles ele aparece. */
    lado?: Lado;
};

const limpo = (valor: Valor) => (typeof valor === "string" ? valor.trim() : valor);
const semId = ({ id: _, ...partes }: Linha) => partes;
const mesmo = (x: Valor | Linha[], y: Valor | Linha[]): boolean =>
    Array.isArray(x) && Array.isArray(y) ? x.length === y.length && x.every((linha, i) => iguais(semId(linha), semId(y[i]))) : limpo(x as Valor) === limpo(y as Valor);
const iguais = <C extends Record<string, Valor | Linha[]>>(x: C, y: C) => Object.keys(x).every((campo) => mesmo(x[campo], y[campo]));

const mudarCada = <C extends object>(campos: C, como: (valor: Valor | Linha[], campo: string) => unknown) =>
    Object.fromEntries(Object.entries(campos).map(([campo, valor]) => [campo, como(valor, campo)])) as C;
const limpos = <C extends object>(campos: C): C => mudarCada(campos, (valor) => (Array.isArray(valor) ? valor.map(limpos) : limpo(valor)));
/** A regra salva com os `id` das linhas que estão na tela: com outros, o foco e os erros perderiam a linha. */
const comAsLinhasDe = <C extends Campos>(salva: C, tela: C): C =>
    mudarCada(salva, (valor, campo) => {
        const antes = tela[campo];
        return Array.isArray(valor) && Array.isArray(antes) && valor.length === antes.length ? valor.map((l, i) => ({ ...l, id: antes[i].id })) : valor;
    });

/** O que há em `onde`: o valor do campo ou, de uma linha, o da parte. A linha que não existe não tem nenhum. */
function valorEm<C extends Campos>(campos: C, onde: string): Valor | Linha[] {
    const [campo, linha, parte] = onde.split("/");
    const valor = campos[campo];
    return linha == null || !Array.isArray(valor) ? valor : valor.find((l) => l.id === linha)?.[parte];
}

/** `message` já diz à pessoa o que houve, inteiro. */
export class JaExplicado extends Error {}

/** Para o tipo que salva em mais de um pedido: uma parte foi gravada, e `message` diz o quê. */
export class SalvaEmParte extends JaExplicado {
    /** `gravada`: como a regra ficou no banco, se ela já existia. */
    constructor(
        message: string,
        readonly gravada?: Gravada,
    ) {
        super(message);
    }
}

type Opcoes = { id: number | null; aoSalvar: (id: number) => void; aoExcluir: () => void };

/**
 * O que está escrito na tela e o que está gravado. Quem manda é a pessoa: se a regra muda em outra janela, a tela só
 * acompanha enquanto nada foi mexido aqui; depois disso, ela diz o que houve e espera.
 */
export function useFormulario<R extends Gravada, C extends Campos>(definicao: Definicao<R, C>, { id, aoSalvar, aoExcluir }: Opcoes) {
    const { tipo, vazia, abrir, tambem } = definicao;
    const { data: regras } = useRegrasDoTipo<R>(tipo);
    const mudarLista = useMudarLista<R>(tipo);

    const agora = regras?.find((r) => r.id === id);
    // Excluída em outra janela, a tela ainda sabe como ela era.
    const [regra, setRegra] = useState(agora);
    if (agora && agora !== regra) setRegra(agora);
    const gravada = agora && abrir(agora);

    /** O que havia quando a pessoa começou a mexer. */
    const [partida, setPartida] = useState<C>(gravada ?? vazia);
    const [campos, setCampos] = useState<C>(partida);
    const mudou = !iguais(campos, partida);
    const mudouFora = !!gravada && !iguais(gravada, partida);
    const recomecar = (de: C) => {
        setPartida(de);
        setCampos(de);
    };
    if (mudouFora && (!mudou || iguais(campos, gravada))) recomecar(gravada);

    const [tentou, setTentou] = useState(false);
    const [recusado, setRecusado] = useState<Problema<C> | null>(null);
    const [falha, setFalha] = useState("");
    const [nadaMudou, setNadaMudou] = useState(false);
    const [ocupado, setOcupado] = useState<"" | "Salvando" | "Conferindo">("");
    // O estado só chega na próxima renderização, e o segundo clique de um duplo vem antes dela.
    const emCurso = useRef(false);
    const naTela = useRef(true);
    useEffect(() => {
        naTela.current = true;
        return () => {
            naTela.current = false;
        };
    }, []);

    const sumiu = id != null && !!regras && !agora;
    const nova = id == null || sumiu;
    const mexeu = (onde: Onde<C>) => !mesmo(valorEm(campos, onde), valorEm(partida, onde));
    /** O que já estava errado na regra gravada não impede de mudar outra coisa nela. */
    const impede = ({ campo, por = [], sempre }: Problema<C>) => nova || sempre || [campo, ...por].some(mexeu);

    const semNome: Problema<C> = { campo: "nome", texto: `Dê um nome ${tipo.feminino ? "à" : "ao"} ${tipo.nome}.` };
    const comNome = (problemas: Problema<C>[]) => (campos.nome.trim() ? problemas : [semNome, ...problemas]);

    const elementos = useRef<Partial<Record<string, HTMLElement | null>>>({});
    const focar = (campo: string) => elementos.current[campo]?.focus();
    /** Para o foco chegar a `onde`: um campo, ou um botão de uma linha, que não tem erro para mostrar. */
    const refDe = (onde: string) => (elemento: HTMLElement | null) => {
        elementos.current[onde] = elemento;
    };

    /** Os lugares que podem receber o foco depois da próxima renderização, do preferido em diante. */
    const depois = useRef<string[]>([]);
    useLayoutEffect(() => {
        const lugar = depois.current.find((onde) => elementos.current[onde]);
        depois.current = [];
        if (lugar) focar(lugar);
    });
    /** Quem acrescenta, move ou remove uma linha leva o foco: o botão clicado pode não existir mais. */
    const focarDepois = (...lugares: string[]) => {
        depois.current = lugares;
    };

    /** O que há de errado em `onde` e já é hora de dizer. */
    const ditos = (onde: Onde<C>, problemas: Problema<C>[] = []): Problema<C>[] =>
        recusado?.campo === onde ? [recusado] : comNome(problemas).filter((p) => p.campo === onde && (p.jaDito || (tentou && impede(p))));

    /** O que todo campo precisa: por onde receber o foco e o que há de errado com ele. */
    const ligar = (onde: Onde<C>, problemas?: Problema<C>[]) => ({ refCampo: refDe(onde), erro: ditos(onde, problemas)[0]?.texto });

    const mudar = (novos: Partial<C>) => {
        setCampos((antes) => ({ ...antes, ...novos }));
        setNadaMudou(false);
        if (recusado && recusado.campo.split("/")[0] in novos) setRecusado(null);
    };

    /** Se dá para salvar. Se não dá, leva o foco ao primeiro campo com problema. */
    const conferir = (problemas: Problema<C>[]): boolean => {
        const primeiro = comNome(problemas).find(impede);
        if (!primeiro) return true;
        setTentou(true);
        focar(primeiro.campo);
        return false;
    };

    /** Lê do banco o que decide uma pergunta. Se não dá para ler, a tela diz isso, e a resposta é `undefined`. */
    const consultar = async <T,>(ler: () => Promise<T>, seFalhar: string): Promise<T | undefined> => {
        if (emCurso.current) return undefined;
        emCurso.current = true;
        setOcupado("Conferindo");
        setFalha("");
        try {
            return await ler();
        } catch (erro) {
            setFalha(erro instanceof JaExplicado ? erro.message : explicarFalha(seFalhar, erro));
            return undefined;
        } finally {
            emCurso.current = false;
            setOcupado("");
        }
    };

    const trocar = (nela: R) => (todas: R[]) =>
        todas.some((r) => r.id === nela.id) ? todas.map((r) => (r.id === nela.id ? { ...r, ...nela } : r)) : [nela, ...todas];

    /** Se há o que tentar salvar. Se não há, a tela já diz por quê. */
    const podeSalvar = (problemas: Problema<C>[]): boolean => {
        if (emCurso.current) return false;
        setFalha("");
        if (nova || mudou) return conferir(problemas);
        setNadaMudou(true);
        return false;
    };

    /** O caminho de salvar, da primeira leitura ao último pedido: um por vez, e o que falhar nele a tela diz. */
    const salvando = async (fazer: (dizer: typeof setOcupado) => Promise<void>) => {
        emCurso.current = true;
        try {
            await fazer(setOcupado);
        } catch (erro) {
            await explicar(erro);
        } finally {
            emCurso.current = false;
            setOcupado("");
        }
    };

    const lerDoBanco = async () => (nova ? undefined : semEnvelope<R>(await definicao.ler(id)));

    /** Se outra janela a mudou desde `antes`, e esta ainda não disse: agora ela diz, e quem decide é a pessoa. */
    const mudadaFora = (noBanco: R | undefined, antes: R | undefined): boolean => {
        if (!noBanco || !antes || iguais(abrir(noBanco), abrir(antes))) return false;
        void mudarLista(trocar(noBanco));
        return true;
    };

    /** O primeiro pedido sai antes de qualquer espera: o que se conferiu até aqui é o que vai. */
    const gravar = async (noBanco: R | undefined, escolha?: unknown) => {
        const corpo = definicao.paraEnviar(limpos(campos), noBanco ?? regra, escolha);
        const salva = semEnvelope<R>(await (nova ? definicao.criar(corpo) : definicao.mudar(id, corpo)));
        await mudarLista(trocar(salva), tambem);
        const aSalva = comAsLinhasDe(abrir(salva), campos);
        setPartida(aSalva);
        // O que foi digitado enquanto ela salvava ainda falta salvar.
        setCampos((escrito) => (iguais(escrito, campos) ? aSalva : escrito));
        setTentou(false);
        if (naTela.current) aoSalvar(salva.id);
        // Ela passou a ser outra, como a chave avulsa que foi completada: a de antes não existe mais.
        if (!nova && salva.id !== id) await mudarLista((todas) => todas.filter((r) => r.id !== id));
    };

    const explicar = async (erro: unknown) => {
        const { campoDoConflito } = definicao;
        const conflito = (erro as { response?: { status?: number } }).response?.status === 409 && mensagemDoErro(erro);
        if (!nova && naoExiste(erro)) await mudarLista((todas) => todas.filter((r) => r.id !== id));
        else if (conflito && campoDoConflito) {
            setRecusado({ campo: campoDoConflito, texto: conflito });
            focar(campoDoConflito);
        } else {
            const ficou = erro instanceof SalvaEmParte ? (erro.gravada as R | undefined) : undefined;
            setFalha(erro instanceof JaExplicado ? erro.message : explicarFalha("Não foi possível salvar", erro));
            // Ele pode ter recusado algo que outra janela mudou: com o que é de agora, a tela mostra o quê.
            await mudarLista(ficou ? trocar(ficou) : (todas) => todas, tambem);
            // O que já foi gravado não é mudança de outra janela, nem falta salvar.
            if (ficou) setPartida(abrir(ficou));
        }
    };

    const excluir = async () => {
        try {
            await definicao.excluir(id!);
        } catch (erro) {
            // A recusa pode ser porque outra janela passou a usá-la: a lista de agora diz por quem.
            void mudarLista((todas) => todas, tambem);
            throw erro;
        }
        await mudarLista((todas) => todas.filter((r) => r.id !== id), tambem);
        if (naTela.current) aoExcluir();
    };

    const situacao = () => {
        if (ocupado) return ocupado;
        if (mudou) return "Mudanças não salvas";
        if (id == null) return "";
        return nadaMudou ? "Nada mudou, não há o que salvar" : "Tudo salvo";
    };

    return {
        tipo,
        id,
        campos,
        mudar,
        mudou,
        ligar,
        ditos,
        refDe,
        focar,
        focarDepois,
        /** Como está no banco, ou como era antes de outra janela a excluir. */
        regra,
        sumiu,
        mudouFora,
        gravada: agora,
        nova,
        usarGravada: () => gravada && recomecar(gravada),
        consultar,
        podeSalvar,
        conferir,
        salvando,
        lerDoBanco,
        mudadaFora,
        gravar,
        excluir,
        situacao: situacao(),
        falha,
    };
}

export type Formulario<R extends Gravada, C extends Campos> = ReturnType<typeof useFormulario<R, C>>;
