import { QueryClient } from "@tanstack/react-query";

/** O servidor é local: estar sem internet não impede nada, e o padrão da biblioteca seria esperar por ela. */
const networkMode = "always";

export const novoQueryClient = () =>
    new QueryClient({
        defaultOptions: {
            queries: {
                networkMode,
                // Voltar para a janela não busca nada de novo, a não ser a lista de bases (`useBasesQuery`).
                refetchOnWindowFocus: false,
                retry: 1,
                staleTime: 5_000,
            },
            mutations: { networkMode },
        },
    });
