import { QueryClient } from "@tanstack/react-query";

/** O servidor é local: estar sem internet não impede nada, e o padrão da biblioteca seria esperar por ela. */
const networkMode = "always";

export const novoQueryClient = () =>
    new QueryClient({
        defaultOptions: {
            queries: {
                networkMode,
                // Sem refetch em foco: quem pergunta de tempos em tempos diz isso em `refetchInterval`.
                refetchOnWindowFocus: false,
                retry: 1,
                staleTime: 5_000,
            },
            mutations: { networkMode },
        },
    });
