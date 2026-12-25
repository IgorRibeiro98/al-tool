import { Toaster } from "@/components/ui/sonner";
import { QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, Navigate, Route, RouterProvider, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { lazy, Suspense, useEffect, useState } from 'react';
import { CarregandoPagina, Layout } from "@/components/Layout";
import { ENDERECO, situacaoDaLicenca, useLicenca } from "@/hooks/useLicenca";
import { novoQueryClient } from "@/lib/queryClient";
import { SoSemLicenca } from "@/pages/licenca/SoSemLicenca";
import { PaginaQuebrada } from "@/pages/PaginaQuebrada";
import { enderecoDaRegra, TIPOS, type Tipo } from "@/pages/regras/tipos";
import { ThemeProvider } from "next-themes";

// Code-splitting: cada página vira um chunk carregado sob demanda.
const Bases = lazy(() => import("./pages/bases/Bases"));
const ImportarBases = lazy(() => import("./pages/bases/ImportarBases"));
const UmaBase = lazy(() => import("./pages/bases/UmaBase"));
const Conciliacoes = lazy(() => import("./pages/conciliacoes/Conciliacoes"));
const NovaConciliacao = lazy(() => import("./pages/conciliacoes/NovaConciliacao"));
const Resultado = lazy(() => import("./pages/resultado/Resultado"));
const Atribuicoes = lazy(() => import("./pages/atribuicoes/Atribuicoes"));
const NovaAtribuicao = lazy(() => import("./pages/atribuicoes/NovaAtribuicao"));
const ResultadoAtribuicao = lazy(() => import("./pages/atribuicoes/ResultadoAtribuicao"));
const Regras = lazy(() => import("./pages/regras/Regras"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Ativar = lazy(() => import("./pages/licenca/Ativar"));
const Bloqueada = lazy(() => import("./pages/licenca/Bloqueada"));

const queryClient = novoQueryClient();

/** `/configs/...`, onde ficavam as telas de cada tipo de regra. */
function EnderecoAntigo({ tipo }: { tipo: Tipo }) {
    const { id } = useParams();
    const { state } = useLocation();
    return <Navigate replace to={enderecoDaRegra(tipo, id === "new" ? "nova" : id)} state={state} />;
}

/** Sem licença que valha, leva para a tela dela. Quem traz de volta é `SoSemLicenca`. */
function LicenseGate(): null {
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const { data, isLoading, isError } = useLicenca();

    useEffect(() => {
        // Sem saber a situação, o app fica aberto.
        if (isLoading || isError || /^\/license(\/|$)/.test(pathname)) return;
        const situacao = situacaoDaLicenca(data);
        if (situacao !== "valida") navigate(ENDERECO[situacao], { replace: true });
    }, [isLoading, isError, data, pathname, navigate]);

    return null;
}

/** À parte do `App` para os testes, que precisam de um cache novo a cada vez. */
export const Rotas = () => (
    <>
        <LicenseGate />
        <Suspense fallback={<CarregandoPagina />}>
            <Routes>
                <Route path="/" element={<Layout />}>
                    <Route index element={<Conciliacoes />} />
                    <Route path="conciliacoes" element={<Navigate to="/" replace />} />
                    <Route path="conciliacoes/new" element={<NovaConciliacao />} />
                    <Route path="conciliacoes/:id" element={<Resultado />} />
                    <Route path="bases" element={<Bases />} />
                    <Route path="bases/new" element={<ImportarBases />} />
                    <Route path="bases/:id" element={<UmaBase />} />
                    <Route path="atribuicoes" element={<Atribuicoes />} />
                    <Route path="atribuicoes/new" element={<NovaAtribuicao />} />
                    <Route path="atribuicoes/:id" element={<ResultadoAtribuicao />} />
                    {/* Uma rota só: de uma regra à outra, a lista continua na tela, onde estava. */}
                    <Route path="regras/:tipo?/:id?" element={<Regras />} />
                    {TIPOS.map((tipo) => (
                        <Route key={tipo.id} path={`configs/${tipo.antigo}/:id?`} element={<EnderecoAntigo tipo={tipo} />} />
                    ))}
                    {/* A chave de um lado e o par tinham cada um a sua tela. */}
                    <Route path="configs/keys" element={<Navigate replace to={enderecoDaRegra("chaves")} />} />
                    <Route path="*" element={<NotFound />} />
                </Route>
                <Route element={<SoSemLicenca />}>
                    <Route path={ENDERECO.ativar} element={<Ativar />} />
                    <Route path={ENDERECO.bloqueada} element={<Bloqueada />} />
                    <Route path="/license/*" element={<Navigate to={ENDERECO.ativar} replace />} />
                </Route>
            </Routes>
        </Suspense>
    </>
);

const App = () => {
    // Um roteador de dados, com as rotas de sempre dentro: só ele deixa perguntar antes de voltar (`useSairSemSalvar`).
    const [roteador] = useState(() => createBrowserRouter([{ path: "*", element: <Rotas />, errorElement: <PaginaQuebrada /> }]));
    return (
        <ThemeProvider attribute="class" defaultTheme="system">
            <QueryClientProvider client={queryClient}>
                <Toaster />
                <RouterProvider router={roteador} />
            </QueryClientProvider>
        </ThemeProvider>
    );
};

export default App;
