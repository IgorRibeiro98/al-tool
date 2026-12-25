import { useQueryClient } from "@tanstack/react-query";
import { Settings, Trash2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { DialogoConfirmar } from "@/components/razonete/DialogoConfirmar";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLicenca } from "@/hooks/useLicenca";
import { useLeituraAutomatica } from "@/hooks/usePreferencias";
import { data, inteiro } from "@/lib/formato";
import { maintenanceCleanup, maintenanceCleanupStorage } from "@/services/maintenanceService";

type Limpeza = {
    acao: string;
    texto: string;
    feito: string;
    apagar: () => Promise<{ data: { failedFiles?: number } }>;
    digitar?: string;
};

const SO_ARQUIVOS: Limpeza = {
    acao: "Apagar só os arquivos",
    texto:
        "Apaga as planilhas originais guardadas e os ZIPs. Bases e resultados continuam. " +
        "Para ler uma base de novo, será preciso importá-la outra vez.",
    feito: "Arquivos apagados",
    apagar: maintenanceCleanupStorage,
};
const TUDO: Limpeza = {
    acao: "Apagar bases e conciliações",
    texto: "Apaga bases, conciliações, atribuições e arquivos. Regras, chaves e subtipos continuam.",
    feito: "Bases e conciliações apagadas",
    apagar: maintenanceCleanup,
    digitar: "APAGAR",
};
const LIMPEZAS = [SO_ARQUIVOS, TUDO];

/** A limpeza terminou, mas `n` arquivos continuam no disco. */
function sobraram(limpeza: Limpeza, n: number) {
    const inicio =
        limpeza === TUDO
            ? "As bases, conciliações e atribuições foram apagadas, mas não foi possível apagar"
            : "Não foi possível apagar";
    return n === 1
        ? `${inicio} 1 arquivo. Se estiver aberto em outro programa, feche e tente de novo.`
        : `${inicio} ${inteiro(n)} arquivos. Se estiverem abertos em outro programa, feche e tente de novo.`;
}

/** De uma conciliação, base ou atribuição aberta para a lista dela. Os outros endereços ficam como estão. */
const listaDoItem = (pathname: string) => pathname.replace(/^\/(?:conciliacoes|(bases|atribuicoes))\/\d+$/, "/$1");

/** Tema, leitura automática, limpezas e validade da licença. */
export function Preferencias() {
    const { theme, setTheme } = useTheme();
    const [lerAoChegar, setLerAoChegar] = useLeituraAutomatica();
    const { data: licenca } = useLicenca();
    const validade = licenca?.status === "active" && data(licenca.expiresAt);

    const [aberta, setAberta] = useState<Limpeza | null>(null);
    const [falha, setFalha] = useState("");
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { pathname } = useLocation();

    const apagar = async (limpeza: Limpeza) => {
        setFalha("");
        let ficaram: number;
        try {
            ficaram = (await limpeza.apagar()).data.failedFiles ?? 0;
        } catch (erro) {
            const motivo = (erro as { response?: { data?: { error?: string } } })?.response?.data?.error;
            setFalha(motivo ? `Não foi possível apagar: ${motivo}` : "Não foi possível apagar. Tente de novo.");
            void queryClient.invalidateQueries(); // se parou no meio, parte já foi apagada
            throw erro;
        }
        const destino = limpeza === TUDO ? listaDoItem(pathname) : pathname;
        const sai = destino !== pathname;
        if (sai) navigate(destino, { replace: true });
        // Sem filtro: a limpeza mexe em todas as listas. Quem sai não busca de novo o item que não existe mais;
        // a lista se atualiza ao abrir.
        void queryClient.invalidateQueries({ refetchType: sai ? "none" : "active" });
        if (ficaram > 0) {
            const aviso = sobraram(limpeza, ficaram);
            setFalha(aviso);
            throw new Error(aviso); // o diálogo continua aberto, para tentar de novo
        }
        toast.success(limpeza.feito);
    };

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 self-center data-[state=open]:bg-accent"
                        aria-label="Preferências"
                    >
                        <Settings />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-60">
                    <DropdownMenuRadioGroup aria-label="Tema" value={theme} onValueChange={setTheme}>
                        <DropdownMenuLabel className="text-[13px] font-normal text-muted-foreground">Tema</DropdownMenuLabel>
                        <DropdownMenuRadioItem value="light">Claro</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="dark">Escuro</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="system">Do sistema</DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuCheckboxItem
                        checked={lerAoChegar}
                        onCheckedChange={setLerAoChegar}
                        onSelect={(e) => e.preventDefault()} // continua aberto, para ver a marca mudar
                    >
                        Ler arquivos assim que chegam
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuSeparator />
                    {LIMPEZAS.map((limpeza) => (
                        <DropdownMenuItem
                            key={limpeza.acao}
                            className="gap-2"
                            onSelect={() => {
                                setFalha("");
                                setAberta(limpeza);
                            }}
                        >
                            <Trash2 className="size-4 shrink-0 text-marca-erro" />
                            {limpeza.acao}
                        </DropdownMenuItem>
                    ))}
                    {validade && (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="text-[13px] font-normal text-muted-foreground">
                                Licença ativa até {validade}
                            </DropdownMenuLabel>
                        </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            {LIMPEZAS.map((limpeza) => (
                <DialogoConfirmar
                    key={limpeza.acao}
                    aberto={aberta === limpeza}
                    aoFechar={() => setAberta(null)}
                    titulo={`${limpeza.acao}?`}
                    confirmar={limpeza.acao}
                    aoConfirmar={() => apagar(limpeza)}
                    digitar={limpeza.digitar}
                >
                    <p>{limpeza.texto}</p>
                    {falha && (
                        <p role="alert" className="mt-3 font-semibold">
                            {falha}
                        </p>
                    )}
                </DialogoConfirmar>
            ))}
        </>
    );
}
