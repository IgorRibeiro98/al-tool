import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";

import { contem } from "@/lib/texto";
import { cn } from "@/lib/utils";

const Select = SelectPrimitive.Root;

const SelectGroup = SelectPrimitive.Group;

const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.Trigger>,
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
    <SelectPrimitive.Trigger
        ref={ref}
        className={cn(
            "flex h-10 w-full items-center justify-between rounded-md border border-linha bg-background px-3 py-2 text-sm placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1",
            className,
        )}
        {...props}
    >
        {children}
        <SelectPrimitive.Icon asChild>
            <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
    <SelectPrimitive.ScrollUpButton
        ref={ref}
        className={cn("flex cursor-default items-center justify-center py-1", className)}
        {...props}
    >
        <ChevronUp className="h-4 w-4" />
    </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
    <SelectPrimitive.ScrollDownButton
        ref={ref}
        className={cn("flex cursor-default items-center justify-center py-1", className)}
        {...props}
    >
        <ChevronDown className="h-4 w-4" />
    </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

type SelectChildProps = { children?: React.ReactNode };

const childText = (child: React.ReactNode): string => {
    if (!child) return '';
    if (typeof child === 'string') return child;
    if (Array.isArray(child)) return child.map(childText).join(' ');
    if (React.isValidElement<SelectChildProps>(child) && child.props.children) {
        return childText(child.props.children);
    }
    return '';
};

const MINIMO_PARA_BUSCAR = 8;

const contarOpcoes = (children: React.ReactNode): number =>
    React.Children.toArray(children).reduce<number>((soma, ch) => {
        if (!React.isValidElement<SelectChildProps>(ch)) return soma;
        return soma + (ch.type === SelectItem ? 1 : contarOpcoes(ch.props.children));
    }, 0);

// Fora da busca, o item só some da vista. Se saísse da árvore, o Radix trocaria o item que ele guarda para receber
// o foco e o levaria para lá, tirando-o de quem digita. Desabilitado, as setas passam por cima dele.
const mostrar = (
    ch: React.ReactElement<SelectChildProps & { style?: React.CSSProperties; disabled?: boolean }>,
    serve: boolean,
) =>
    serve
        ? ch
        : React.cloneElement(ch, { style: { ...ch.props.style, display: 'none' }, ...(ch.type === SelectItem && { disabled: true }) });

const primeiraAchada = (lista: Element) => lista.querySelector<HTMLElement>('[role=option]:not([data-disabled])');

const SelectContent = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.Content>,
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & { searchable?: boolean }
>(({ className, children, position = "popper", searchable = true, onKeyDown, onCloseAutoFocus, ...props }, ref) => {
    const [query, setQuery] = React.useState('');
    const campo = React.useRef<HTMLInputElement>(null);
    const comBusca = searchable && contarOpcoes(children) >= MINIMO_PARA_BUSCAR;

    const filteredChildren = React.useMemo(() => {
        if (!comBusca) return children;
        const q = query.trim();
        const serve = (ch: React.ReactNode) => !q || contem(childText(React.isValidElement<SelectChildProps>(ch) ? ch.props.children : ch), q);
        // Também sem nada digitado: a primeira letra não pode trocar as `key`, que o `toArray` reescreve.
        return React.Children.toArray(children).map((ch) => {
            if (!React.isValidElement<SelectChildProps>(ch)) return q ? null : ch;
            if (ch.type !== SelectGroup) return mostrar(ch, serve(ch));
            const doGrupo = React.Children.toArray(ch.props.children);
            return mostrar(
                React.cloneElement(ch, {}, doGrupo.map((gc) => (React.isValidElement<SelectChildProps>(gc) ? mostrar(gc, serve(gc)) : gc))),
                doGrupo.some(serve),
            );
        });
    }, [children, query, comBusca]);

    // O Radix anula o Tab e não conhece a busca: pelo teclado, ninguém chegaria a ela.
    const irParaBusca = (e: React.KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || !comBusca || !campo.current) return;
        const noComeco = e.target === primeiraAchada(e.currentTarget);
        if (e.key !== 'Tab' && !(e.key === 'ArrowUp' && noComeco)) return;
        e.preventDefault();
        campo.current.focus();
    };
    const sairDaBusca = (e: React.KeyboardEvent<HTMLInputElement>) => {
        e.stopPropagation();
        if (e.key !== 'Tab' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const lista = e.currentTarget.closest('[role=listbox]');
        if (lista) primeiraAchada(lista)?.focus();
    };

    return (
        <SelectPrimitive.Portal>
            <SelectPrimitive.Content
                ref={ref}
                className={cn(
                    "relative z-50 max-h-[min(24rem,var(--radix-select-content-available-height))] min-w-[8rem] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-120 data-[state=open]:duration-120 data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
                    position === "popper" &&
                    "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
                    className,
                )}
                position={position}
                onKeyDown={irParaBusca}
                onCloseAutoFocus={(e) => {
                    onCloseAutoFocus?.(e);
                    setQuery('');
                }}
                {...props}
            >
                <SelectScrollUpButton />
                <SelectPrimitive.Viewport
                    className={cn(
                        "p-1",
                        comBusca && "scroll-pt-12",
                        position === "popper" &&
                        "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]",
                    )}
                >
                    {comBusca && (
                        // Presa em cima: a lista abre rolada até a opção escolhida, e a busca ficaria fora da vista.
                        <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-popover px-3 pb-2 pt-1">
                            <input
                                ref={campo}
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Pesquisar..."
                                className="w-full rounded-md border border-linha bg-background px-2 py-1 text-sm"
                                onKeyDown={sairDaBusca}
                                onKeyUp={(e) => e.stopPropagation()}
                                onKeyPress={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                            />
                        </div>
                    )}

                    {filteredChildren}
                </SelectPrimitive.Viewport>
                <SelectScrollDownButton />
            </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
    );
});
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.Label>,
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
    <SelectPrimitive.Label ref={ref} className={cn("py-1.5 pl-8 pr-2 text-sm font-semibold", className)} {...props} />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.Item>,
    // `detalhe`: embaixo do texto. Não entra no campo, no nome da opção nem na busca.
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & { detalhe?: React.ReactNode }
>(({ className, children, detalhe, ...props }, ref) => {
    const id = React.useId();
    return (
        <SelectPrimitive.Item
            ref={ref}
            aria-describedby={detalhe ? id : undefined}
            className={cn(
                "relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm -outline-offset-2 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 focus:bg-accent focus:text-accent-foreground",
                detalhe && "flex-col items-stretch",
                className,
            )}
            {...props}
        >
            <span className={cn("absolute left-2 flex h-3.5 w-3.5 items-center justify-center", detalhe && "top-2")}>
                <SelectPrimitive.ItemIndicator>
                    <Check className="h-4 w-4" />
                </SelectPrimitive.ItemIndicator>
            </span>

            <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
            {detalhe && <span id={id}>{detalhe}</span>}
        </SelectPrimitive.Item>
    );
});
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
    React.ElementRef<typeof SelectPrimitive.Separator>,
    React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
    <SelectPrimitive.Separator ref={ref} className={cn("-mx-1 my-1 h-px bg-muted", className)} {...props} />
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export {
    Select,
    SelectGroup,
    SelectValue,
    SelectTrigger,
    SelectContent,
    SelectLabel,
    SelectItem,
    SelectSeparator,
    SelectScrollUpButton,
    SelectScrollDownButton,
};
