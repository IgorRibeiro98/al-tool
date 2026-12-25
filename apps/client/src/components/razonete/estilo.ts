import { cn } from "@/lib/utils";

/** O nome da rodada, da base ou da pendência: o que se lê primeiro em cada célula. */
export const NOME = "text-[15.5px] font-[650] leading-5 tracking-normal [overflow-wrap:anywhere]";

/** Texto que leva a outro lugar, sem o peso de um botão. */
export const ELO = "rounded font-semibold underline decoration-linha underline-offset-4 hover:decoration-foreground";

/** Campo de busca com ícone: a moldura, que mostra o foco, o texto e o botão de limpar dentro dela. */
export const BUSCA = {
    moldura:
        "flex h-8 items-center rounded-md border border-linha bg-background outline-offset-1 has-[input:focus-visible]:outline has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-foreground",
    texto: "h-full min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden",
    limpar: "flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground -outline-offset-2 hover:bg-muted hover:text-foreground",
};

/** Um rótulo de coluna. A que a base não tem leva o traço do erro. */
export const ficha = (falta?: boolean) =>
    cn("rounded bg-muted px-[7px] text-[13px] font-semibold leading-5 [overflow-wrap:anywhere]", falta && "ring-1 ring-inset ring-marca-erro");
