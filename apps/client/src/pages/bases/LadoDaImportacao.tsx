import { useId, useRef, type ReactNode, type Ref } from "react";
import { AreaTracejada } from "@/components/razonete/AreaTracejada";
import { ConviteParaSoltar } from "@/components/razonete/ConviteParaSoltar";
import { useSoltar } from "@/hooks/useSoltar";
import { ACEITOS } from "@/lib/arquivosAceitos";
import type { Lado } from "@/lib/bases";
import { cn } from "@/lib/utils";
import { NOME_DO_LADO, outroLado, type Fora } from "./importacao";
import { NaoEntraram } from "./NaoEntraram";

type LadoDaImportacaoProps = {
    lado: Lado;
    /** Os arquivos deste lado. */
    children: ReactNode[];
    fora: Fora;
    travado: boolean;
    refArea: Ref<HTMLButtonElement>;
    /** `id` da frase que diz o que falta, enquanto não há arquivo nenhum. */
    explicadaPor?: string;
    aoSoltar: (arquivos: File[]) => void;
    aoDispensar: () => void;
};

/** Uma metade da tela. Ela inteira recebe o que é solto, e rola sozinha. */
export function LadoDaImportacao({ lado, children, fora, travado, refArea, explicadaPor, aoSoltar, aoDispensar }: LadoDaImportacaoProps) {
    const titulo = useId();
    const escolha = useRef<HTMLInputElement>(null);
    const { sobre, eventos } = useSoltar(travado ? undefined : aoSoltar);
    const qual = NOME_DO_LADO[lado].toLowerCase();
    const temArquivo = children.length > 0;
    const direita = lado === "b";
    return (
        <fieldset
            {...eventos}
            disabled={travado}
            aria-labelledby={titulo}
            // Com muitos arquivos, a área tracejada pode estar fora da vista.
            className={cn("flex min-h-0 min-w-0 flex-col transition-colors [&_button:disabled]:opacity-50", direita ? "pr-5" : "pl-5", sobre && "bg-primary/[.07]")}
        >
            <h2 id={titulo} className={cn("titulo shrink-0 border-b-[3px] border-foreground pb-1.5 text-[17px] leading-6", direita && "pl-5")}>
                {NOME_DO_LADO[lado]}
            </h2>
            <div className={cn("flex min-h-0 flex-1 flex-col", direita ? "border-l-2 border-foreground pl-[18px]" : "pr-[18px]")}>
                {fora.arquivos.length > 0 && (
                    <NaoEntraram key={fora.vez} arquivos={fora.arquivos} la={NOME_DO_LADO[outroLado(lado)]} aoDispensar={aoDispensar} />
                )}
                {/* `relative`: os campos escondidos do Radix são absolutos, e fora daqui esticariam a página. */}
                {/* Os 4px de cada lado são do contorno do foco, que a rolagem cortaria. */}
                <div className="relative -mx-1 min-h-0 flex-1 overflow-y-auto px-1 py-3.5">
                    {temArquivo && <div className="mb-3.5 space-y-3">{children}</div>}
                    <AreaTracejada refArea={refArea} acesa={sobre} explicadaPor={explicadaPor} aoClicar={() => escolha.current?.click()}>
                        <ConviteParaSoltar alto={!temArquivo}>{`Solte ${temArquivo ? "outro" : "o"} arquivo ${qual}`}</ConviteParaSoltar>
                    </AreaTracejada>
                    <input
                        ref={escolha}
                        type="file"
                        multiple
                        hidden
                        accept={ACEITOS}
                        onChange={(e) => {
                            const arquivos = Array.from(e.target.files ?? []);
                            e.target.value = ""; // senão, escolher de novo o que foi tirado não faria nada
                            if (arquivos.length > 0) aoSoltar(arquivos);
                        }}
                    />
                </div>
            </div>
        </fieldset>
    );
}
