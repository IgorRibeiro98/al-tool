import { Loader2, Trash2, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDevolverFoco } from "@/hooks/useDevolverFoco";

type DialogoConfirmarProps = {
    aberto: boolean;
    aoFechar: () => void;
    /** Diz o que será apagado: "Excluir Fornecedores 10/2025?" */
    titulo: string;
    /** O que vai junto e o que fica. */
    children: ReactNode;
    /** O mesmo verbo do botão que abriu o diálogo. */
    confirmar: string;
    /** Do botão que confirma. Sem escolher, é a lixeira em vermelho, de quem apaga. `null`: nenhum. */
    icone?: LucideIcon | null;
    tom?: "perigo" | "neutro";
    /**
     * O diálogo espera a promessa e fecha quando ela dá certo. Se ela falhar, ele continua aberto para outra
     * tentativa, e quem mostra o erro é quem chama.
     */
    aoConfirmar: () => Promise<unknown> | void;
    manter?: string;
    /** Texto exato que a pessoa precisa digitar para liberar a confirmação. */
    digitar?: string;
};

/** Só para o que não tem volta. O foco começa em `manter`. */
export function DialogoConfirmar(props: DialogoConfirmarProps) {
    const { aberto, aoFechar } = props;
    const [ocupado, setOcupado] = useState(false);
    const conteudo = useRef<HTMLDivElement>(null);
    const manter = useRef<HTMLButtonElement>(null);
    const foco = useDevolverFoco();

    const executar = async () => {
        conteudo.current?.focus(); // os botões vão travar, e um botão travado perde o foco
        setOcupado(true);
        try {
            await props.aoConfirmar();
        } catch (erro) {
            console.error(`"${props.confirmar}" falhou`, erro);
            flushSync(() => setOcupado(false)); // travado, o botão não recebe o foco
            manter.current?.focus();
            return;
        }
        setOcupado(false);
        aoFechar();
    };

    return (
        <AlertDialog open={aberto} onOpenChange={(abre) => !abre && !ocupado && aoFechar()}>
            <AlertDialogContent {...foco} ref={conteudo} className="max-w-[430px] gap-0 bg-card px-6 py-5 outline-none">
                {/* Fechado, ele ainda fica 120ms na tela: o segundo clique de um clique duplo não pode valer. */}
                <Conteudo {...props} ocupado={ocupado} travado={ocupado || !aberto} executar={executar} refManter={manter} />
            </AlertDialogContent>
        </AlertDialog>
    );
}

type ConteudoProps = DialogoConfirmarProps & {
    ocupado: boolean;
    travado: boolean;
    executar: () => void;
    refManter: RefObject<HTMLButtonElement>;
};

/** À parte para o texto digitado sumir quando o diálogo fecha. */
function Conteudo(props: ConteudoProps) {
    const { titulo, children, confirmar, icone = Trash2, tom = "perigo", manter = "Manter", digitar } = props;
    const { ocupado, travado, executar, refManter } = props;
    const [texto, setTexto] = useState("");
    const idCampo = useId();
    const Icone = ocupado ? Loader2 : icone;
    return (
        <>
            <AlertDialogTitle className="text-balance leading-6 [overflow-wrap:anywhere]">{titulo}</AlertDialogTitle>
            <AlertDialogDescription asChild className="mt-1.5 text-foreground">
                <div>{children}</div>
            </AlertDialogDescription>
            {digitar && (
                <div className="mt-4 text-sm">
                    <label htmlFor={idCampo}>
                        Digite <strong className="font-semibold">{digitar}</strong> para confirmar
                    </label>
                    <Input
                        id={idCampo}
                        className="mt-1.5 h-9"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={ocupado}
                        value={texto}
                        onChange={(e) => setTexto(e.target.value)}
                    />
                </div>
            )}
            <AlertDialogFooter className="mt-5">
                <AlertDialogCancel ref={refManter} className="h-9 px-3" disabled={travado}>
                    {manter}
                </AlertDialogCancel>
                <Button variant="outline" size="sm" disabled={travado || (!!digitar && texto !== digitar)} onClick={executar}>
                    {Icone && <Icone className={ocupado ? "animate-spin" : tom === "perigo" ? "text-marca-erro" : undefined} />}
                    {confirmar}
                </Button>
            </AlertDialogFooter>
        </>
    );
}
