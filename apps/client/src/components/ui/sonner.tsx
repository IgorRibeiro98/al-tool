import { useTheme } from "next-themes";
import { Toaster as Sonner, toast } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

// Acima do `RodapeAcoes`, para nunca cobrir um botão dele, mesmo com a frase em três linhas. Em rem, porque
// ele cresce com o tamanho do texto; igual em toda tela, para o aviso aparecer sempre no mesmo lugar.
const ACIMA_DO_RODAPE = { bottom: "5.5rem" };

const Toaster = ({ ...props }: ToasterProps) => {
    const { theme = "system" } = useTheme();

    return (
        <Sonner
            theme={theme as ToasterProps["theme"]}
            className="toaster group font-sans"
            offset={ACIMA_DO_RODAPE}
            mobileOffset={ACIMA_DO_RODAPE}
            toastOptions={{
                classNames: {
                    toast:
                        "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
                    description: "group-[.toast]:text-muted-foreground",
                    actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
                    cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
                },
            }}
            {...props}
        />
    );
};

export { Toaster, toast };
