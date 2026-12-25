import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ENDERECO, useLicenca } from "@/hooks/useLicenca";
import { Moldura } from "./Moldura";
import { porQueBloqueou, porQueNaoVerificou } from "./textos";

/** A resposta é local e chega na hora: sem isto, não se vê que verificou. */
const TEMPO_DE_VER = 400;

const Bloqueada = () => {
    const { data: licenca, refetch } = useLicenca();
    const [verificando, setVerificando] = useState(false);
    const [resultado, setResultado] = useState("");
    const { titulo, texto } = porQueBloqueou(licenca);

    const verificar = async () => {
        if (verificando) return;
        setVerificando(true);
        setResultado("");
        const [{ error }] = await Promise.all([refetch(), new Promise((passou) => setTimeout(passou, TEMPO_DE_VER))]);
        // Se ela voltou a valer, `SoSemLicenca` já levou para o app.
        setResultado(error ? porQueNaoVerificou(error) : "A licença continua bloqueada.");
        setVerificando(false);
    };

    return (
        <Moldura
            titulo={titulo}
            apoio={
                <>
                    <p>{texto}</p>
                    <p className="mt-2">Suas bases e conciliações continuam guardadas neste computador.</p>
                </>
            }
        >
            <Button className="mt-5 h-[42px] w-full aria-disabled:opacity-50" aria-disabled={verificando || undefined} onClick={() => void verificar()}>
                {verificando && <Loader2 aria-hidden="true" className="animate-spin" />}
                {verificando ? "Verificando" : "Verificar de novo"}
            </Button>
            <Button asChild variant="outline" className="mt-2 h-[42px] w-full">
                <Link to={ENDERECO.ativar}>Digitar a chave</Link>
            </Button>
            {/* A altura fica reservada: a tela é centrada, e a frase empurraria os botões. */}
            <p role="status" className="mt-3 min-h-10 leading-5">
                {resultado}
            </p>
        </Moldura>
    );
};

export default Bloqueada;
