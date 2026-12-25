import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Anuncio } from "@/components/razonete/Anuncio";
import { Campo } from "@/components/razonete/Campo";
import { ELO } from "@/components/razonete/estilo";
import { Button } from "@/components/ui/button";
import { ENDERECO, situacaoDaLicenca, useLicenca } from "@/hooks/useLicenca";
import { cn } from "@/lib/utils";
import { activateLicense } from "@/services/licenseService";
import { Moldura } from "./Moldura";
import { FALTA_A_CHAVE, JA_VENCIDA, NAO_CONFIRMOU, porQueNaoAtivou } from "./textos";

const Ativar = () => {
    const { data: licenca, refetch } = useLicenca();
    const navigate = useNavigate();
    const [chave, setChave] = useState("");
    const [ativando, setAtivando] = useState(false);
    const [erro, setErro] = useState({ vez: 0, texto: "" });
    const campo = useRef<HTMLInputElement>(null);

    // Ao abrir e a cada erro, já com a frase no campo: o leitor de tela a lê junto com ele.
    useEffect(() => campo.current?.focus(), [erro.vez]);

    const recusar = (texto: string) => setErro(({ vez }) => ({ vez: vez + 1, texto }));
    const semErro = () => setErro(({ vez }) => ({ vez, texto: "" }));

    const ativar = async (e: FormEvent) => {
        e.preventDefault();
        if (ativando) return;
        const limpa = chave.trim();
        setChave(limpa);
        if (!limpa) return recusar(FALTA_A_CHAVE);
        semErro();
        setAtivando(true);
        try {
            await activateLicense(limpa);
            const { data, isError } = await refetch();
            // Sem saber a situação, o app abre: é o que ele faz sempre.
            if (isError || situacaoDaLicenca(data) === "valida") {
                toast.success("Licença ativada");
                navigate("/", { replace: true });
            } else recusar(data?.status === "expired" ? JA_VENCIDA : NAO_CONFIRMOU);
        } catch (falha) {
            recusar(porQueNaoAtivou(falha));
        }
        setAtivando(false);
    };

    return (
        <Moldura titulo="Ative sua licença" apoio="A chave veio no e-mail da compra. Só esta etapa precisa de internet.">
            <form noValidate onSubmit={(e) => void ativar(e)} className="mt-5">
                <Campo
                    rotulo="Chave de licença"
                    exemplo="XXXX-XXXX-XXXX-XXXX"
                    refCampo={campo}
                    valor={chave}
                    aoMudar={(texto) => {
                        if (ativando) return; // o erro que voltar é da chave enviada
                        setChave(texto);
                        semErro();
                    }}
                    erro={erro.texto}
                    className="[&_input]:h-[42px]"
                />
                <Button type="submit" className="mt-3 h-[42px] w-full aria-disabled:opacity-50" aria-disabled={ativando || undefined}>
                    {ativando && <Loader2 aria-hidden="true" className="animate-spin" />}
                    {ativando ? "Ativando" : "Ativar"}
                </Button>
            </form>
            {situacaoDaLicenca(licenca) === "bloqueada" && (
                <Link to={ENDERECO.bloqueada} className={cn(ELO, "mt-3 inline-flex min-h-7 items-center")}>
                    Voltar
                </Link>
            )}
            <Anuncio {...erro} />
        </Moldura>
    );
};

export default Ativar;
