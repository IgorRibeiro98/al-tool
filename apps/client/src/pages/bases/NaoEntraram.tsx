import { TriangleAlert, X } from "lucide-react";
import { FORMATOS } from "@/lib/arquivosAceitos";
import { emLista } from "@/lib/periodo";
import type { Motivo, NaoEntrou } from "./importacao";

type NaoEntraramProps = {
    arquivos: NaoEntrou[];
    /** O nome do outro lado. */
    la: string;
    aoDispensar: () => void;
};

/** Os arquivos soltos que ficaram de fora, e por quê. Fica até a pessoa dispensar ou pôr outros no lugar. */
export function NaoEntraram({ arquivos, la, aoDispensar }: NaoEntraramProps) {
    const porMotivo = (["pdf", "formato", "repetido", "repetidoLa"] as const)
        .map((motivo) => ({ motivo, nomes: arquivos.filter((a) => a.motivo === motivo).map((a) => a.nome) }))
        .filter(({ nomes }) => nomes.length > 0);
    return (
        // Fora da parte que rola: quem solta no meio de uma lista comprida também precisa ver.
        <div role="alert" className="flex max-h-[40%] shrink-0 gap-2 border-b py-2.5">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-marca-aviso" />
            {/* É o texto que rola, sem o botão: assim o navegador deixa rolar também pelo teclado. */}
            <div className="min-w-0 flex-1 space-y-1 overflow-y-auto leading-5 [overflow-wrap:anywhere]">
                {porMotivo.map(({ motivo, nomes }) => (
                    <p key={motivo}>
                        <b className="font-semibold">{emLista(nomes)}</b>: {porQue(motivo, nomes.length > 1, la)}
                    </p>
                ))}
            </div>
            <button
                type="button"
                aria-label="Dispensar aviso"
                onClick={aoDispensar}
                className="-mt-1 flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted"
            >
                <X aria-hidden="true" className="size-4" />
            </button>
        </div>
    );
}

function porQue(motivo: Motivo, varios: boolean, la: string) {
    const repetido = (onde: string) => (varios ? `já estão ${onde}, e entram uma vez só.` : `já está ${onde}, e entra uma vez só.`);
    return {
        pdf: "PDF não é aceito. Exporte o relatório em Excel ou TXT.",
        formato: `formato não aceito. Use ${FORMATOS}.`,
        repetido: repetido("aqui"),
        repetidoLa: repetido(`em ${la}`),
    }[motivo];
}
