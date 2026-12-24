import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Falha } from "@/components/razonete/Falha";
import { Button } from "@/components/ui/button";
import { emLista } from "@/lib/periodo";
import type { AtribuicaoRun } from "@/services/atribuicaoService";
import { Aviso, Corpo } from "../resultado/SemResultado";
import { nomeDaChave } from "./textos";

export const NaoExiste = () => (
    <Aviso titulo="Esta atribuição não existe mais">
        <p>Ela foi excluída, ou o endereço está errado.</p>
        <Button asChild variant="outline" className="mt-4 h-9 px-3">
            <Link to="/atribuicoes">Ir para Atribuições</Link>
        </Button>
    </Aviso>
);

export const NaoAbriu = (props: Parameters<typeof Falha>[0]) => (
    <Aviso titulo="Não foi possível abrir a atribuição">
        <Falha {...props} />
    </Aviso>
);

const NoLugarDaTabela = ({ titulo, children }: { titulo: string; children: ReactNode }) => (
    <Corpo>
        <h2 className="titulo mb-1 text-[17px] leading-6">{titulo}</h2>
        {children}
    </Corpo>
);

export const ResultadoNaoAbriu = (props: Parameters<typeof Falha>[0]) => (
    <NoLugarDaTabela titulo="Não foi possível abrir o resultado">
        <Falha {...props} />
    </NoLugarDaTabela>
);

const FazerOutra = () => (
    <Button asChild variant="outline" className="mt-4 h-9 px-3">
        <Link to="/atribuicoes/new">Nova atribuição</Link>
    </Button>
);

export function NadaCasou({ run }: { run: AtribuicaoRun }) {
    const chaves = (run.keys ?? []).map(nomeDaChave);
    return (
        <NoLugarDaTabela titulo="Nenhuma linha achou par">
            <p className="max-w-[70ch] leading-5 [overflow-wrap:anywhere]">
                Nada foi copiado. {chaves.length > 0 && `O par foi procurado por ${emLista(chaves)}. `}
                Confira se as duas bases são do mesmo período e se as colunas da chave têm os mesmos dados dos dois lados.
            </p>
            <FazerOutra />
        </NoLugarDaTabela>
    );
}

export const ResultadoSumiu = () => (
    <NoLugarDaTabela titulo="O resultado não existe mais">
        <p className="max-w-[70ch] leading-5">A tabela desta atribuição foi apagada. Para ver o resultado, faça a cópia de novo.</p>
        <FazerOutra />
    </NoLugarDaTabela>
);
