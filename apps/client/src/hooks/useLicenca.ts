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

/** A tela de cada situação que não deixa usar o app. */
export const ENDERECO = { ativar: "/license/activate", bloqueada: "/license/blocked" } as const;

const BLOQUEADAS = ["expired", "blocked", "blocked_offline"];

/** O que ela deixa fazer: usar o app, ativar, ou nada até alguém resolver. */
export function situacaoDaLicenca(licenca?: Licenca): "valida" | "ativar" | "bloqueada" {
    const status = licenca?.status;
    if (!status || status === "not_activated") return "ativar";
    return BLOQUEADAS.includes(status) ? "bloqueada" : "valida";
}
