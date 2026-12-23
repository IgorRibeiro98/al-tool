import { Link } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";

const TELAS = [
    { nome: "Regras de conciliação", para: "/configs/conciliacao" },
    { nome: "Estorno", para: "/configs/estorno" },
    { nome: "Cancelamento", para: "/configs/cancelamento" },
    { nome: "Mapeamento", para: "/configs/mapeamento" },
    { nome: "Chaves", para: "/configs/keys" },
    { nome: "Pares de chaves", para: "/configs/key-pairs" },
    { nome: "Subtipos", para: "/configs/subtypes" },
];

/** Leva às telas antigas até a tela nova de Regras ficar pronta. */
export default function IndiceProvisorio() {
    return (
        <>
            <CabecalhoPagina titulo="Regras" />
            <ul aria-label="Regras" className="mx-5 max-w-md border-t-[3px] border-foreground">
                {TELAS.map(({ nome, para }) => (
                    <li key={para} className="border-b">
                        <Link to={para} className="flex h-10 items-center px-3 font-medium -outline-offset-2 hover:bg-accent">
                            {nome}
                        </Link>
                    </li>
                ))}
            </ul>
        </>
    );
}
