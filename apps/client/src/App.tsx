import { Toaster as AppToaster } from "@/components/ui/toaster";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation, useNavigate, Navigate } from "react-router-dom";
import { lazy, Suspense, useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchLicenseStatus } from '@/services/licenseService';
import { Layout } from "@/components/Layout";
import { ThemeProvider } from "next-themes";

// Code-splitting: cada página vira um chunk carregado sob demanda.
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Bases = lazy(() => import("./pages/Bases"));
const NewBase = lazy(() => import("./pages/NewBase"));
const BaseDetails = lazy(() => import("./pages/BaseDetails"));
const ConfigCancelamento = lazy(() => import("./pages/ConfigCancelamento"));
const ConfigEstorno = lazy(() => import("./pages/ConfigEstorno"));
const ConfigConciliacao = lazy(() => import("./pages/ConfigConciliacao"));
const NewConfigCancelamento = lazy(() => import("./pages/NewConfigCancelamento"));
const EditConfigCancelamento = lazy(() => import("./pages/EditConfigCancelamento"));
const NewConfigEstorno = lazy(() => import("./pages/NewConfigEstorno"));
const EditConfigEstorno = lazy(() => import("./pages/EditConfigEstorno"));
const NewConfigConciliacao = lazy(() => import("./pages/NewConfigConciliacao"));
const EditConfigConciliacao = lazy(() => import("./pages/EditConfigConciliacao"));
const ConfigMapeamento = lazy(() => import("./pages/ConfigMapeamento"));
const ConfigSubtypes = lazy(() => import("./pages/ConfigSubtypes"));
const ConfigKeys = lazy(() => import("./pages/ConfigKeys"));
const KeysPairs = lazy(() => import("./pages/KeysPairs"));
const NewConfigMapeamento = lazy(() => import("./pages/NewConfigMapeamento"));
const EditConfigMapeamento = lazy(() => import("./pages/EditConfigMapeamento"));
const Conciliacoes = lazy(() => import("./pages/Conciliacoes"));
const NewConciliacao = lazy(() => import("./pages/NewConciliacao"));
const ConciliacaoDetails = lazy(() => import("./pages/ConciliacaoDetails"));
const Atribuicoes = lazy(() => import("./pages/Atribuicoes"));
const NewAtribuicao = lazy(() => import("./pages/NewAtribuicao"));
const AtribuicaoDetails = lazy(() => import("./pages/AtribuicaoDetails"));
const NotFound = lazy(() => import("./pages/NotFound"));
const LicenseActivate = lazy(() => import("./pages/LicenseActivate"));
const LicenseBlocked = lazy(() => import("./pages/LicenseBlocked"));

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            // App desktop local: sem refetch agressivo em foco; pollings são
            // declarados explicitamente via refetchInterval em cada página.
            refetchOnWindowFocus: false,
            retry: 1,
            staleTime: 5_000,
        },
    },
});

const RouteFallback = () => (
    <div className="flex items-center justify-center py-24 text-muted-foreground" role="status" aria-label="Carregando página">
        <Loader2 className="h-6 w-6 animate-spin" />
    </div>
);

interface LicenseStatusResponse {
    status?: string;
}

function LicenseGate(): null {
    const { pathname } = useLocation();
    const navigate = useNavigate();

    const { data, isLoading, isError } = useQuery<LicenseStatusResponse>({
        queryKey: ['licenseStatus'],
        queryFn: () => {
            return fetchLicenseStatus().then((res) => res.data);
        },
        staleTime: 10_000,
        retry: false,
        refetchOnWindowFocus: false,
    });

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

const App = () => (
    <ThemeProvider attribute="class" defaultTheme="system">
        <QueryClientProvider client={queryClient}>
            <TooltipProvider>
                <AppToaster />
                <SonnerToaster />
                <BrowserRouter>
                    <LicenseGate />
                    <Suspense fallback={<RouteFallback />}>
                        <Routes>
                            <Route path="/" element={<Layout />}>
                                <Route index element={<Dashboard />} />
                                <Route path="bases" element={<Bases />} />
                                <Route path="bases/new" element={<NewBase />} />
                                <Route path="bases/:id" element={<BaseDetails />} />
                                <Route path="configs/cancelamento" element={<ConfigCancelamento />} />
                                <Route path="configs/cancelamento/:id" element={<EditConfigCancelamento />} />
                                <Route path="configs/cancelamento/new" element={<NewConfigCancelamento />} />
                                <Route path="configs/estorno" element={<ConfigEstorno />} />
                                <Route path="configs/estorno/new" element={<NewConfigEstorno />} />
                                <Route path="configs/estorno/:id" element={<EditConfigEstorno />} />
                                <Route path="configs/conciliacao" element={<ConfigConciliacao />} />
                                <Route path="configs/conciliacao/new" element={<NewConfigConciliacao />} />
                                <Route path="configs/conciliacao/:id" element={<EditConfigConciliacao />} />
                                <Route path="configs/mapeamento" element={<ConfigMapeamento />} />
                                <Route path="configs/keys" element={<ConfigKeys />} />
                                <Route path="configs/key-pairs" element={<KeysPairs />} />
                                <Route path="configs/subtypes" element={<ConfigSubtypes />} />
                                <Route path="configs/mapeamento/new" element={<NewConfigMapeamento />} />
                                <Route path="configs/mapeamento/:id" element={<EditConfigMapeamento />} />
                                <Route path="conciliacoes" element={<Conciliacoes />} />
                                <Route path="conciliacoes/new" element={<NewConciliacao />} />
                                <Route path="conciliacoes/:id" element={<ConciliacaoDetails />} />
                                <Route path="atribuicoes" element={<Atribuicoes />} />
                                <Route path="atribuicoes/new" element={<NewAtribuicao />} />
                                <Route path="atribuicoes/:id" element={<AtribuicaoDetails />} />
                            </Route>
                            <Route path="license/activate" element={<LicenseActivate />} />
                            <Route path="license/blocked" element={<LicenseBlocked />} />
                            <Route path="license" element={<Navigate to="/license/activate" replace />} />
                            <Route path="*" element={<NotFound />} />
                        </Routes>
                    </Suspense>
                </BrowserRouter>
            </TooltipProvider>
        </QueryClientProvider>
    </ThemeProvider>
);

export default App;
