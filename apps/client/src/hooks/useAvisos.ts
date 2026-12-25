import { useQuery } from "@tanstack/react-query";
import { fetchAvisos, type EscopoAviso } from "@/services/avisosService";
import { retry } from "./useNotas";

export function useAvisos(escopo: EscopoAviso, id: number, options?: { refetchOnMount: "always" }) {
    return useQuery({ queryKey: ["avisos", escopo, id], queryFn: () => fetchAvisos(escopo, id), retry, ...options });
}
