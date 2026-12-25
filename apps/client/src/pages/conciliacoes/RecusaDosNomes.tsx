import { explicarFalha, mensagemDoErro } from "@/hooks/useNotas";
import { Problema } from "./Problema";

/** Por que os nomes não foram gravados, junto de onde se tentou. */
export function RecusaDosNomes({ erro, className }: { erro: unknown; className?: string }) {
    return (
        <div role="alert" className={className}>
            <Problema>{mensagemDoErro(erro) ?? explicarFalha("Não deu para saber se os nomes foram gravados", erro)}</Problema>
        </div>
    );
}
