import { Navigate, Outlet, useLocation } from "react-router-dom";
import { CarregandoPagina } from "@/components/Layout";
import { ENDERECO, situacaoDaLicenca, useLicenca } from "@/hooks/useLicenca";

/** Só mostra uma tela de licença a quem precisa dela, e só depois de saber: quem tem licença não a vê nem por um instante. */
export function SoSemLicenca() {
    const { data, isFetched } = useLicenca();
    const { pathname } = useLocation();
    // Não é `isLoading`: ele volta a valer ao verificar de novo depois de uma falha, e a tela sumiria.
    if (!isFetched) return <CarregandoPagina />;
    const situacao = situacaoDaLicenca(data);
    if (data && situacao === "valida") return <Navigate to="/" replace />;
    if (pathname === ENDERECO.bloqueada && situacao !== "bloqueada") return <Navigate to={ENDERECO.ativar} replace />;
    return <Outlet />;
}
