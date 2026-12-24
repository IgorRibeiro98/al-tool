import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { basesQueryKey } from "@/hooks/useBases";
import { useDevolverFoco } from "@/hooks/useDevolverFoco";
import { explicarFalha } from "@/hooks/useNotas";
import { periodoDaBase } from "@/lib/bases";
import { patchBase } from "@/services/baseService";

type DialogoRenomearProps = { base: Base; aberto: boolean; aoFechar: () => void };

export function DialogoRenomear({ base, aberto, aoFechar }: DialogoRenomearProps) {
    const [salvando, setSalvando] = useState(false);
    const foco = useDevolverFoco();
    return (
        <Dialog open={aberto} onOpenChange={(abre) => !abre && !salvando && aoFechar()}>
            <DialogContent {...foco} aria-describedby={undefined} className="max-w-[430px] gap-0 bg-card px-6 py-5 text-sm outline-none">
                <DialogTitle className="pr-8 leading-6">Renomear ou trocar período</DialogTitle>
                <Formulario base={base} salvando={salvando} aoSalvar={setSalvando} aoFechar={aoFechar} />
            </DialogContent>
        </Dialog>
    );
}

type FormularioProps = { base: Base; salvando: boolean; aoSalvar: (salvando: boolean) => void; aoFechar: () => void };

/** À parte para começar de novo com o que está gravado cada vez que o diálogo abre. */
function Formulario({ base, salvando, aoSalvar, aoFechar }: FormularioProps) {
    const cache = useQueryClient();
    const [gravado] = useState({ nome: base.nome ?? "", periodo: periodoDaBase(base) ?? "" });
    const [nome, setNome] = useState(gravado.nome);
    const [periodo, setPeriodo] = useState(gravado.periodo);
    const [tentou, setTentou] = useState(false);
    const [falha, setFalha] = useState("");
    const campoNome = useRef<HTMLInputElement>(null);
    const campoPeriodo = useRef<HTMLInputElement>(null);

    const salvar = async (e: FormEvent) => {
        e.preventDefault();
        if (salvando) return;
        const novo = { nome: nome.trim(), periodo: periodo.trim() };
        setTentou(true);
        setFalha("");
        if (!novo.nome) return campoNome.current?.focus();
        if (!novo.periodo) return campoPeriodo.current?.focus();
        if (novo.nome === gravado.nome && novo.periodo === gravado.periodo) return aoFechar();
        aoSalvar(true);
        try {
            await patchBase(base.id, novo);
            // O diálogo só sai com o nome novo já na tela.
            await Promise.all([basesQueryKey, ["conciliacoes"]].map((queryKey) => cache.invalidateQueries({ queryKey })));
            aoFechar();
        } catch (erro) {
            setFalha(explicarFalha("Não foi possível salvar", erro));
            // Se outra janela excluiu a base, a tela descobre assim.
            void cache.invalidateQueries({ queryKey: [...basesQueryKey, base.id] });
        }
        aoSalvar(false);
    };

    return (
        <form noValidate onSubmit={(e) => void salvar(e)} className="mt-3">
            <Campo
                rotulo="Nome"
                refCampo={campoNome}
                valor={nome}
                aoMudar={setNome}
                erro={tentou && !nome.trim() ? "Dê um nome à base." : ""}
            />
            <Campo
                rotulo="Período"
                dica="MM/AAAA"
                refCampo={campoPeriodo}
                valor={periodo}
                aoMudar={setPeriodo}
                erro={tentou && !periodo.trim() ? "Diga o período, como 11/2025." : ""}
            />
            {falha && (
                <p role="alert" className="mt-3 font-semibold leading-5 [overflow-wrap:anywhere]">
                    {falha}
                </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
                <Button type="button" variant="ghost" className="h-9 px-3" disabled={salvando} onClick={aoFechar}>
                    Cancelar
                </Button>
                {/* `aria-disabled`, e não `disabled`: travado, o botão perderia o foco. */}
                <Button type="submit" className="h-9 px-3 aria-disabled:opacity-50" aria-disabled={salvando || undefined}>
                    {salvando && <Loader2 aria-hidden="true" className="animate-spin" />}
                    Salvar
                </Button>
            </div>
        </form>
    );
}

type CampoProps = {
    rotulo: string;
    dica?: string;
    refCampo: RefObject<HTMLInputElement>;
    valor: string;
    aoMudar: (texto: string) => void;
    erro: string;
};

function Campo({ rotulo, dica, refCampo, valor, aoMudar, erro }: CampoProps) {
    const id = useId();
    const explicado = [dica && `${id}-dica`, erro && `${id}-erro`].filter(Boolean).join(" ");
    return (
        <div className="mt-3">
            <div className="flex items-baseline justify-between gap-3">
                <label htmlFor={id} className="font-semibold leading-5">
                    {rotulo}
                </label>
                {dica && (
                    <span id={`${id}-dica`} className="text-[13px] text-muted-foreground">
                        {dica}
                    </span>
                )}
            </div>
            <Input
                ref={refCampo}
                id={id}
                className="mt-1.5 h-9 aria-[invalid=true]:border-marca-erro"
                autoComplete="off"
                required
                aria-invalid={erro ? true : undefined}
                aria-describedby={explicado || undefined}
                value={valor}
                onChange={(e) => aoMudar(e.target.value)}
            />
            {erro && (
                <p id={`${id}-erro`} className="mt-1 text-[13px] leading-5">
                    {erro}
                </p>
            )}
        </div>
    );
}
