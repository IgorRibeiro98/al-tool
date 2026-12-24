import { useState, type ReactNode } from "react";
import { Campo, type CampoProps } from "@/components/razonete/Campo";
import { chaveDoPeriodo, podeVirarPeriodo } from "@/lib/periodo";

type CampoPeriodoProps = Omit<CampoProps, "rotulo" | "recado" | "aoSair"> & {
    /** Mais o que dizer sob o campo. */
    children?: ReactNode;
};

/** O período é texto livre, como no servidor. O que não é mês e ano vale, e a tela diz o que acontece com a base. */
export function CampoPeriodo({ valor, aoMudar, children, ...campo }: CampoPeriodoProps) {
    const [digitando, setDigitando] = useState(false);
    const foraDosMeses = !!valor.trim() && !chaveDoPeriodo(valor) && !(digitando && podeVirarPeriodo(valor));
    return (
        <Campo
            {...campo}
            rotulo="Período"
            valor={valor}
            aoMudar={(texto) => {
                setDigitando(true);
                aoMudar(texto);
            }}
            aoSair={() => setDigitando(false)}
            recado={
                (foraDosMeses || children) && (
                    <>
                        {foraDosMeses && <p>Não é mês e ano, como 11/2025. A base vai ficar fora dos meses.</p>}
                        {children}
                    </>
                )
            }
        />
    );
}
