import { useQuery } from "@tanstack/react-query";
import { fetchLicenseStatus } from "@/services/licenseService";

export type Licenca = { status?: string; expiresAt?: string | null };

/** Situação da licença. Com o licenciamento desligado, a API responde "active", sem data. */
export function useLicenca() {
    return useQuery<Licenca>({
        queryKey: ["licenseStatus"],
        queryFn: () => fetchLicenseStatus().then((res) => res.data),
        staleTime: 10_000,
        retry: false,
        refetchOnWindowFocus: false,
    });
}
