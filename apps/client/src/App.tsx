import { Toaster as AppToaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Outlet, useLocation, useNavigate, useParams, Navigate } from "react-router-dom";
import { lazy, Suspense, useEffect } from 'react';
import { CarregandoPagina, Layout } from "@/components/Layout";
import { useLicenca } from "@/hooks/useLicenca";
import { novoQueryClient } from "@/lib/queryClient";
import { enderecoDaRegra, TIPOS, type Tipo } from "@/pages/regras/tipos";
import { ThemeProvider } from "next-themes";

// Code-splitting: cada página vira um chunk carregado sob demanda.
const Bases = lazy(() => import("./pages/bases/Bases"));
const ImportarBases = lazy(() => import("./pages/bases/ImportarBases"));
const UmaBase = lazy(() => import("./pages/bases/UmaBase"));
const ConfigConciliacao = lazy(() => import("./pages/ConfigConciliacao"));
const NewConfigConciliacao = lazy(() => import("./pages/NewConfigConciliacao"));
const EditConfigConciliacao = lazy(() => import("./pages/EditConfigConciliacao"));
const ConfigMapeamento = lazy(() => import("./pages/ConfigMapeamento"));
const ConfigKeys = lazy(() => import("./pages/ConfigKeys"));
const KeysPairs = lazy(() => import("./pages/KeysPairs"));
const NewConfigMapeamento = lazy(() => import("./pages/NewConfigMapeamento"));
const EditConfigMapeamento = lazy(() => import("./pages/EditConfigMapeamento"));
const Conciliacoes = lazy(() => import("./pages/conciliacoes/Conciliacoes"));
const NovaConciliacao = lazy(() => import("./pages/conciliacoes/NovaConciliacao"));
const Resultado = lazy(() => import("./pages/resultado/Resultado"));
const Atribuicoes = lazy(() => import("./pages/Atribuicoes"));
const NewAtribuicao = lazy(() => import("./pages/NewAtribuicao"));
const AtribuicaoDetails = lazy(() => import("./pages/AtribuicaoDetails"));
const IndiceProvisorio = lazy(() => import("./pages/regras/IndiceProvisorio"));
const Regras = lazy(() => import("./pages/regras/Regras"));
const NotFound = lazy(() => import("./pages/NotFound"));
const LicenseActivate = lazy(() => import("./pages/LicenseActivate"));
const LicenseBlocked = lazy(() => import("./pages/LicenseBlocked"));

const queryClient = novoQueryClient();

/** A margem que as telas de antes do redesign esperam. Cada rota sai daqui quando a tela dela for reescrita. */
const MargemDasTelasAntigas = () => (
    <div className="p-6">
        <Outlet />
    </div>
);

/** `/configs/...` de um tipo de regra que já tem a tela nova. */
function EnderecoAntigo({ tipo }: { tipo: Tipo }) {
    const { id } = useParams();
    const { state } = useLocation();
    return <Navigate replace to={enderecoDaRegra(tipo, id === "new" ? "nova" : id)} state={state} />;
}

function LicenseGate(): null {
    const { pathname } = useLocation();
    const navigate = useNavigate();

    const { data, isLoading, isError } = useLicenca();

    useEffect(() => {
        if (isLoading) return;
        if (isError) return; // cannot determine license — allow user to proceed

        const status = data?.status;
        const isNotActivated = !status || status === 'not_activated';
        const isBlocked = typeof status === 'string' && ['expired', 'blocked', 'blocked_offline'].includes(status);

        if (pathname.startsWith('/license')) {
            // Licença válida: sai das páginas de licença e volta para o app
            if (!isNotActivated && !isBlocked) {
                navigate('/', { replace: true });
            }
            return;
        }

        if (isNotActivated) {
            navigate('/license/activate', { replace: true });
            return;
        }

        if (isBlocked) {
            navigate('/license/blocked', { replace: true });
            return;
        }
    }, [isLoading, isError, data, pathname, navigate]);

    return null;
}

/** À parte do `App` para os testes, que precisam de um cache novo a cada vez. */
export const Rotas = () => (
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
                <Route path="regras" element={<IndiceProvisorio />} />
                {/* Uma rota só: de uma regra à outra, a lista continua na tela, onde estava. */}
                <Route path="regras/:tipo/:id?" element={<Regras />} />
                {TIPOS.filter((tipo) => tipo.Formulario).map((tipo) => (
                    <Route key={tipo.id} path={`configs/${tipo.antigo}/:id?`} element={<EnderecoAntigo tipo={tipo} />} />
                ))}
                <Route element={<MargemDasTelasAntigas />}>
                    <Route path="configs/conciliacao" element={<ConfigConciliacao />} />
                    <Route path="configs/conciliacao/new" element={<NewConfigConciliacao />} />
                    <Route path="configs/conciliacao/:id" element={<EditConfigConciliacao />} />
                    <Route path="configs/mapeamento" element={<ConfigMapeamento />} />
                    <Route path="configs/keys" element={<ConfigKeys />} />
                    <Route path="configs/key-pairs" element={<KeysPairs />} />
                    <Route path="configs/mapeamento/new" element={<NewConfigMapeamento />} />
                    <Route path="configs/mapeamento/:id" element={<EditConfigMapeamento />} />
                    <Route path="atribuicoes" element={<Atribuicoes />} />
                    <Route path="atribuicoes/new" element={<NewAtribuicao />} />
                    <Route path="atribuicoes/:id" element={<AtribuicaoDetails />} />
                </Route>
            </Route>
            <Route path="license/activate" element={<LicenseActivate />} />
            <Route path="license/blocked" element={<LicenseBlocked />} />
            <Route path="license" element={<Navigate to="/license/activate" replace />} />
            <Route path="*" element={<NotFound />} />
        </Routes>
    </Suspense>
);

const App = () => (
    <ThemeProvider attribute="class" defaultTheme="system">
        <QueryClientProvider client={queryClient}>
            <TooltipProvider>
                <AppToaster />
                <SonnerToaster />
                <BrowserRouter>
                    <LicenseGate />
                    <Rotas />
                </BrowserRouter>
            </TooltipProvider>
        </QueryClientProvider>
    </ThemeProvider>
);

export default App;
