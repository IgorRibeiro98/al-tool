import { useLocation, useSearchParams } from "react-router-dom";

/** `s` filtro, `q` busca, `c` onde buscar, `o` ordem, `p` página, `l` lado (só em rodada que não comparou as bases). */
type Parametro = "s" | "q" | "c" | "o" | "p" | "l";

/** O que a tela mostra fica no endereço, para Voltar funcionar. */
export function useEndereco() {
    const [params, setParams] = useSearchParams();
    const { state } = useLocation();
    const pagina = params.get("p") ?? "";
    return {
        filtro: params.get("s"),
        busca: params.get("q")?.trim() ?? "",
        onde: params.get("c"),
        porDiferenca: params.get("o") === "diferenca",
        lado: params.get("l"),
        pagina: /^[1-9]\d{0,8}$/.test(pagina) ? Number(pagina) : 1,
        /** Nulo tira o parâmetro. `substituir` não cria um passo para Voltar: é para o que muda enquanto se digita. */
        mudar(novos: Partial<Record<Parametro, string | null>>, substituir = false) {
            setParams(
                (atuais) => {
                    const depois = new URLSearchParams(atuais);
                    for (const [nome, valor] of Object.entries(novos)) {
                        if (valor === null) depois.delete(nome);
                        else depois.set(nome, valor);
                    }
                    return depois;
                },
                // O `state` diz de onde a pessoa veio, e continua valendo.
                { replace: substituir, state },
            );
        },
    };
}
