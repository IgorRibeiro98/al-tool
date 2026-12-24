import { Suspense, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { CarregandoPagina } from "@/components/Layout";
import { Falha } from "@/components/razonete/Falha";
import { Button } from "@/components/ui/button";
import { mensagemDoErro } from "@/hooks/useNotas";
import { SAI_DA_PAGINA } from "@/hooks/useSairSemSalvar";
import { ListaDeRegras } from "./ListaDeRegras";
import { Convite, NaoExiste, SemRegra } from "./SemRegra";
import { enderecoDaRegra, TIPOS, type Tipo } from "./tipos";
import { itensDaLista, useRegrasDoTipo } from "./useRegras";
import type { EstadoDaVolta } from "./volta";

/** A lista de regras à esquerda e, à direita, a que o endereço diz. */
export default function Regras() {
    const { tipo: doEndereco, id } = useParams();
    const { state } = useLocation();
    const tipo = TIPOS.find((t) => t.id === doEndereco);
    if (tipo && !tipo.Formulario) return <Navigate replace to={enderecoDaRegra(tipo, id)} state={state} />;
    return (
        // Cada coluna rola sozinha; se a janela for baixa demais para isso, rola a página.
        <div className="grid h-full min-h-[420px] grid-cols-[236px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
            <ListaDeRegras tipo={tipo} aberta={id} />
            <section aria-label="Regra aberta" className="flex min-h-0 min-w-0 flex-col">
                <CaminhoDeVolta />
                {tipo ? (
                    <RegraAberta key={tipo.id} tipo={tipo} id={id} />
                ) : (
                    <SemRegra titulo="Este tipo de regra não existe">
                        <p>O endereço está errado. Escolha uma regra na lista.</p>
                    </SemRegra>
                )}
            </section>
        </div>
    );
}

const VOLTAS = {
    nova: ["A nova conciliação ficou como você deixou.", "Voltar para a nova conciliação"],
    rodada: ["A conciliação ainda não rodou.", "Voltar para a conciliação"],
    lista: ["A conciliação que não rodou continua na lista.", "Voltar para Conciliações"],
};

function CaminhoDeVolta() {
    const { volta, de = "nova" } = (useLocation().state as EstadoDaVolta) ?? {};
    const navegar = useNavigate();
    if (!volta) return null;
    const [recado, voltar] = VOLTAS[de];
    return (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b bg-muted px-5 py-2 text-sm leading-5">
            <p>{recado}</p>
            <Button {...SAI_DA_PAGINA} variant="outline" className="h-8 px-3" onClick={() => navegar(-volta)}>
                {voltar}
            </Button>
        </div>
    );
}

function RegraAberta({ tipo, id }: { tipo: Tipo; id?: string }) {
    const { data, isError, isFetching, error, refetch } = useRegrasDoTipo(tipo);
    const { state } = useLocation();
    const navegar = useNavigate();
    const itens = itensDaLista(data ?? []);

    // A regra que acaba de nascer ganha um id, e com ele outro endereço: a tela, com o foco dela, continua a mesma.
    const [nascida, setNascida] = useState<{ id: string; tela: string; quantas: number }>({ id: "", tela: "", quantas: 0 });
    const tela = id === nascida.id ? nascida.tela : id === "nova" ? `nova-${nascida.quantas}` : `${id}`;
    // Uma vez aberta, quem cuida dela é o formulário: se outra janela a excluir, o que foi digitado não pode sumir.
    const [aberta, setAberta] = useState<string | null>(null);
    const existe = id === "nova" || itens.some((r) => String(r.id) === id);
    if (existe && aberta !== tela) setAberta(tela);

    if (!data && id !== "nova") {
        if (!isError || isFetching) return <CarregandoPagina />;
        return (
            <SemRegra titulo="Não foi possível abrir">
                <Falha mensagem={mensagemDoErro(error)} aoTentar={() => void refetch()} />
            </SemRegra>
        );
    }
    if (id == null) return itens.length > 0 ? <Navigate replace to={enderecoDaRegra(tipo, itens[0].id)} state={state} /> : <Convite tipo={tipo} />;
    // Ela pode ter acabado de ser criada em outra janela.
    if (!existe && aberta !== tela) return isFetching ? <CarregandoPagina /> : <NaoExiste tipo={tipo} />;

    const abrir = (outra?: number) => navegar(enderecoDaRegra(tipo, outra), { replace: true, state });
    const Formulario = tipo.Formulario!;
    return (
        <Suspense fallback={<CarregandoPagina />}>
            <Formulario
                key={tela}
                id={id === "nova" ? null : Number(id)}
                aoSalvar={(salva) => {
                    if (String(salva) === id) return;
                    setNascida(({ quantas }) => ({ id: String(salva), tela, quantas: quantas + 1 }));
                    abrir(salva);
                }}
                aoExcluir={() => {
                    const lugar = itens.findIndex((r) => String(r.id) === id);
                    abrir((itens[lugar + 1] ?? itens[lugar - 1])?.id);
                }}
            />
        </Suspense>
    );
}
