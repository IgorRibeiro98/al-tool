import { ChevronDown, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { BUSCA } from "@/components/razonete/estilo";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { livreParaAtalho } from "@/lib/teclado";
import { cn } from "@/lib/utils";
import type { PaginaDeNotas } from "@/services/notasService";

const ESPERA_MS = 300;

type BuscaNotasProps = {
    /** O nome do campo. */
    nome?: string;
    refCampo: RefObject<HTMLInputElement>;
    /** A busca que está valendo, sem espaço nas pontas. */
    busca: string;
    aoBuscar: (texto: string) => void;
    opcoes?: PaginaDeNotas["searchColumns"];
    onde?: string;
    aoMudarOnde?: (id: string) => void;
};

/** O campo de busca, com a escolha de onde buscar dentro dele. `/` traz o foco para cá. */
export function BuscaNotas({ nome = "Buscar nota", refCampo, busca, aoBuscar, opcoes = [], onde, aoMudarOnde }: BuscaNotasProps) {
    const [texto, setTexto] = useState(busca);
    const [anterior, setAnterior] = useState(busca);
    /** O que este campo mandou buscar e o endereço ainda não mostrou. */
    const [enviada, setEnviada] = useState<string | null>(null);
    if (busca !== anterior) {
        setAnterior(busca);
        setEnviada(null);
        // Se mudou por fora (Voltar, limpar), o campo acompanha. Se é o que saiu daqui, fica como está: quem digita
        // já pode ter escrito mais, e copiar o endereço apagaria isso.
        if (busca !== enviada) setTexto(busca);
    }

    const enviar = useCallback(
        (novo: string) => {
            setEnviada(novo);
            aoBuscar(novo);
        },
        [aoBuscar],
    );
    useEffect(() => {
        const novo = texto.trim();
        if (novo === busca) return;
        const espera = setTimeout(() => enviar(novo), ESPERA_MS);
        return () => clearTimeout(espera);
    }, [texto, busca, enviar]);

    useEffect(() => {
        const aoTeclar = (e: KeyboardEvent) => {
            if (e.key !== "/" || !livreParaAtalho(e)) return;
            e.preventDefault();
            refCampo.current?.focus();
            refCampo.current?.select();
        };
        document.addEventListener("keydown", aoTeclar);
        return () => document.removeEventListener("keydown", aoTeclar);
    }, [refCampo]);

    const escolheu = useRef(false);
    const rotulo = opcoes.find((o) => o.id === onde)?.label;
    return (
        <div role="search" className={cn(BUSCA.moldura, "mr-2 w-[360px]")}>
            <Search aria-hidden="true" className="ml-2.5 size-4 shrink-0 text-muted-foreground" />
            <input
                ref={refCampo}
                type="search"
                aria-label={nome}
                aria-keyshortcuts="/"
                placeholder={nome}
                autoComplete="off"
                spellCheck={false}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && texto.trim() !== busca) enviar(texto.trim());
                }}
                className={cn(BUSCA.texto, "peer")}
            />
            {texto ? (
                <button
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => {
                        setTexto("");
                        if (busca) enviar("");
                        refCampo.current?.focus();
                    }}
                    className={BUSCA.limpar}
                >
                    <X className="size-4" />
                </button>
            ) : (
                <kbd
                    aria-hidden="true"
                    title="Tecla de atalho"
                    className="mr-2 shrink-0 rounded border border-linha px-1.5 font-sans text-[13px] leading-4 text-muted-foreground peer-focus:hidden"
                >
                    /
                </kbd>
            )}
            {rotulo && (
                <DropdownMenu>
                    <DropdownMenuTrigger
                        aria-label={`Buscar em: ${rotulo}`}
                        className="flex h-full max-w-[150px] shrink-0 items-center gap-1 rounded-r-md border-l border-linha pl-2 pr-1.5 text-[13px] -outline-offset-2 hover:bg-muted data-[state=open]:bg-muted"
                    >
                        <span className="truncate">{rotulo}</span>
                        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                        align="end"
                        className="max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] w-60 overflow-y-auto [scrollbar-width:thin]"
                        onCloseAutoFocus={(e) => {
                            // Escolhido onde, falta dizer o quê. Com Esc, o foco volta ao botão, como sempre.
                            if (!escolheu.current) return;
                            escolheu.current = false;
                            e.preventDefault();
                            refCampo.current?.focus();
                        }}
                    >
                        <DropdownMenuRadioGroup
                            aria-label="Buscar em"
                            value={onde}
                            onValueChange={(id) => {
                                escolheu.current = true;
                                aoMudarOnde?.(id);
                            }}
                        >
                            {opcoes.map(({ id, label }) => (
                                <DropdownMenuRadioItem key={id} value={id}>
                                    <span className="truncate" title={label}>
                                        {label}
                                    </span>
                                </DropdownMenuRadioItem>
                            ))}
                        </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
        </div>
    );
}
