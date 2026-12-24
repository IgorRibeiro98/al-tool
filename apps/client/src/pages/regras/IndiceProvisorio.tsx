import { Link } from "react-router-dom";
import { CabecalhoPagina } from "@/components/razonete/CabecalhoPagina";
import { enderecoDaRegra } from "./tipos";

const TELAS = [
    { nome: "Regras de conciliação", para: enderecoDaRegra("conciliacao") },
    { nome: "Estorno", para: enderecoDaRegra("estorno") },
    { nome: "Cancelamento", para: enderecoDaRegra("cancelamento") },
    { nome: "Mapeamento", para: enderecoDaRegra("mapeamento") },
    { nome: "Chaves", para: "/configs/keys" },
    { nome: "Pares de chaves", para: enderecoDaRegra("chaves") },
    { nome: "Subtipos", para: enderecoDaRegra("subtipos") },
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
