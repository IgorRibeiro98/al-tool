import { useQuery } from "@tanstack/react-query";
import { basesQueryKey } from "@/hooks/useBases";
import { explicarFalha, retry } from "@/hooks/useNotas";
import { getColunaValor, setColunaValor } from "@/services/baseService";
import { usePedidos, type Recado } from "./usePedidos";

/** A coluna de valor da base. Escolher uma cria ABS e Inverter, no lugar das que havia. */
export function useColunaDeValor(base: Base) {
    const { pedidos, pedir, emCurso, esquecer } = usePedidos<string, unknown>(base.id, "valor", {
        fazer: (coluna) => setColunaValor(base.id, coluna),
        // A lista também diz se falta a coluna de valor, e isso é um aviso.
        muda: [basesQueryKey, ["avisos", "base", base.id]],
    });
    // Dependem só do arquivo, e achá-las numa planilha larga demora: não se refazem a cada mudança na base.
    const sugestoes = useQuery({
        queryKey: ["sugestoes de valor", base.id, base.ingest_job?.id],
        queryFn: async () => (await getColunaValor(base.id)).data.sugestoes,
        enabled: !base.coluna_valor,
        staleTime: Infinity,
        retry,
    });

    const ultimo = pedidos.at(-1);
    const criando = ultimo?.estado === "pending";
    const recados: Recado[] = [];
    if (criando) {
        recados.push({ chave: "valor", coluna: ultimo.pedido, tipo: "andamento", texto: "Criando ABS e Inverter" });
    } else if (ultimo?.estado === "error") {
        const texto = explicarFalha("A coluna de valor não mudou", ultimo.erro);
        recados.push({ chave: "valor", coluna: ultimo.pedido, tipo: "falha", texto, aoDispensar: () => esquecer(ultimo.id) });
    }

    return {
        sugestoes: base.coluna_valor ? [] : (sugestoes.data ?? []),
        criando,
        recados,
        escolher: (coluna: string) => {
            if (coluna !== base.coluna_valor && !emCurso()) pedir(coluna);
        },
    };
}
