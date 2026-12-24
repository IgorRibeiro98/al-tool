import { explicarFalha } from "@/hooks/useNotas";
import { setBaseColumnMonetary } from "@/services/baseService";
import { ehDinheiro } from "./planilha";
import { usePedidos, type Recado } from "./usePedidos";

type Marca = { coluna: BaseColumn; sim: boolean };

/** A marca de dinheiro. O pedido em curso vale na tela desde o clique; se falhar, volta a valer o que está gravado. */
export function useDinheiro(baseId: number) {
    const { pedidos, pedir, esquecer } = usePedidos<Marca, unknown>(baseId, "dinheiro", {
        fazer: ({ coluna, sim }) => setBaseColumnMonetary(baseId, coluna.id!, sim),
        emOrdem: true,
    });
    const ultimos = new Map(pedidos.map((p) => [p.pedido.coluna.sqlite_name, p]));

    const recados: Recado[] = [...ultimos].flatMap(([coluna, { id, estado, erro }]) => {
        if (estado !== "error") return [];
        const texto = explicarFalha("A coluna não mudou", erro);
        return [{ chave: "dinheiro", coluna, tipo: "falha", texto, aoDispensar: () => esquecer(id) }];
    });

    return {
        recados,
        /** Como a coluna aparece agora. */
        dinheiroEm: (coluna: BaseColumn) => {
            const ultimo = ultimos.get(coluna.sqlite_name);
            return ultimo?.estado === "pending" ? ultimo.pedido.sim : ehDinheiro(coluna);
        },
        marcar: (coluna: BaseColumn, sim: boolean) => pedir({ coluna, sim }),
    };
}
