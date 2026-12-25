import { useNavigate } from "react-router-dom";
import { guardarArquivos } from "@/lib/arquivosPendentes";

/** Abre Importar com o lado e o período já preenchidos, e com os arquivos soltos aqui. */
export function useImportar() {
    const navegar = useNavigate();
    return (lado: BaseType, { periodo, arquivos }: { periodo?: string; arquivos?: File[] } = {}) => {
        if (arquivos?.length) guardarArquivos(lado, arquivos);
        navegar(`/bases/new?lado=${lado}${periodo ? `&periodo=${periodo}` : ""}`);
    };
}
