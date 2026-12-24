import type { QueryKey } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { explicarFalha, mensagemDoErro, naoExiste } from "@/hooks/useNotas";
import type { Gravada, Tipo } from "./tipos";
import { semEnvelope, useMudarLista, useRegrasDoTipo } from "./useRegras";

export type Campos = { nome: string } & Record<string, string | number | boolean | null>;
export type NomeDoCampo<C> = keyof C & string;

/** Como um tipo de regra vai do banco para a tela, e volta. */
export type Definicao<R extends Gravada, C extends Campos> = {
    tipo: Tipo;
    /** A regra nova. */
    vazia: C;
    abrir: (regra: R) => C;
    /** O corpo do pedido. `gravada`: a regra como está no banco, para o que a tela não mostra. */
    paraEnviar: (campos: C, gravada?: R) => unknown;
    ler: (id: number) => Promise<{ data: unknown }>;
    criar: (corpo: unknown) => Promise<{ data: unknown }>;
    mudar: (id: number, corpo: unknown) => Promise<{ data: unknown }>;
    excluir: (id: number) => Promise<unknown>;
    /** O que mais mostra o que está nesta regra, além da lista dela. */
    tambem?: QueryKey[];
};

export type Problema<C> = {
    campo: NomeDoCampo<C>;
    texto: string;
    /** Dito assim que acontece. Sem isto, só depois de tentar salvar. */
    jaDito?: boolean;
    /** Outros campos que, mudados, trazem este problema. */
    por?: NomeDoCampo<C>[];
};

const limpo = <V,>(valor: V) => (typeof valor === "string" ? valor.trim() : valor);
const iguais = <C extends Campos>(x: C, y: C) => Object.keys(x).every((campo) => limpo(x[campo]) === limpo(y[campo]));
const limpos = <C extends Campos>(campos: C) => Object.fromEntries(Object.entries(campos).map(([campo, valor]) => [campo, limpo(valor)])) as C;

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
    const [salvando, setSalvando] = useState(false);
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
    const mexeu = (campo: NomeDoCampo<C>) => limpo(campos[campo]) !== limpo(partida[campo]);
    /** O que já estava errado na regra gravada não impede de mudar outra coisa nela. */
    const impede = ({ campo, por = [] }: Problema<C>) => nova || [campo, ...por].some(mexeu);

    const semNome: Problema<C> = { campo: "nome", texto: `Dê um nome ${tipo.feminino ? "à" : "ao"} ${tipo.nome}.` };
    const comNome = (problemas: Problema<C>[]) => (campos.nome.trim() ? problemas : [semNome, ...problemas]);

    const elementos = useRef<Partial<Record<string, HTMLElement | null>>>({});
    const focar = (campo: string) => elementos.current[campo]?.focus();

    /** O que todo campo precisa: por onde receber o foco e o que há de errado com ele. */
    const ligar = (campo: NomeDoCampo<C>, problemas: Problema<C>[] = []) => {
        const visivel = (p: Problema<C>) => p.campo === campo && (p.jaDito || (tentou && impede(p)));
        return {
            refCampo: (elemento: HTMLElement | null) => {
                elementos.current[campo] = elemento;
            },
            erro: recusado?.campo === campo ? recusado.texto : comNome(problemas).find(visivel)?.texto,
        };
    };

    const mudar = (novos: Partial<C>) => {
        setCampos((antes) => ({ ...antes, ...novos }));
        setNadaMudou(false);
        if (recusado && recusado.campo in novos) setRecusado(null);
    };

    const salvar = async (problemas: Problema<C>[]) => {
        if (emCurso.current) return;
        setFalha("");
        if (!nova && !mudou) return setNadaMudou(true);
        const primeiro = comNome(problemas).find(impede);
        if (primeiro) {
            setTentou(true);
            return focar(primeiro.campo);
        }
        emCurso.current = true;
        setSalvando(true);
        try {
            const noBanco = nova ? undefined : semEnvelope<R>(await definicao.ler(id));
            const trocar = (nela: R) => (todas: R[]) =>
                todas.some((r) => r.id === nela.id) ? todas.map((r) => (r.id === nela.id ? { ...r, ...nela } : r)) : [nela, ...todas];
            // Outra janela a mudou, e esta ainda não disse: agora ela diz, e quem decide é a pessoa.
            if (noBanco && gravada && !iguais(abrir(noBanco), gravada)) return await mudarLista(trocar(noBanco));

            const corpo = definicao.paraEnviar(limpos(campos), noBanco ?? regra);
            const salva = semEnvelope<R>(await (nova ? definicao.criar(corpo) : definicao.mudar(id, corpo)));
            await mudarLista(trocar(salva), tambem);
            setPartida(abrir(salva));
            // O que foi digitado enquanto ela salvava ainda falta salvar.
            setCampos((escrito) => (iguais(escrito, campos) ? abrir(salva) : escrito));
            setTentou(false);
            if (naTela.current) aoSalvar(salva.id);
        } catch (erro) {
            const repetido = (erro as { response?: { status?: number } }).response?.status === 409 && mensagemDoErro(erro);
            if (!nova && naoExiste(erro)) await mudarLista((todas) => todas.filter((r) => r.id !== id));
            else if (repetido) {
                setRecusado({ campo: "nome", texto: repetido });
                focar("nome");
            } else setFalha(explicarFalha("Não foi possível salvar", erro));
        } finally {
            emCurso.current = false;
            setSalvando(false);
        }
    };

    const excluir = async () => {
        await definicao.excluir(id!);
        await mudarLista((todas) => todas.filter((r) => r.id !== id), tambem);
        if (naTela.current) aoExcluir();
    };

    const situacao = () => {
        if (salvando) return "Salvando";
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
        /** Como está no banco, ou como era antes de outra janela a excluir. */
        regra,
        sumiu,
        mudouFora,
        usarGravada: () => gravada && recomecar(gravada),
        salvar,
        excluir,
        situacao: situacao(),
        falha,
    };
}

export type Formulario<R extends Gravada, C extends Campos> = ReturnType<typeof useFormulario<R, C>>;
