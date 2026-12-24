import type { FC } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, XCircle } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useAvisos } from '@/hooks/useAvisos';
import { cn } from '@/lib/utils';
import type { Aviso, EscopoAviso } from '@/services/avisosService';

/** `cartao`: o das telas de antes do redesign. `painel`: letra de 13px, sem monoespaçada, e botão fácil de acertar. */
const VISUAIS = {
    cartao: { erro: 'text-destructive', falha: 'text-destructive', botao: 'text-xs', tabela: 'text-xs', celula: 'font-mono' },
    painel: { erro: 'text-marca-erro', falha: '', botao: 'min-h-7 text-[13px]', tabela: 'text-[13px]', celula: '' },
} as const;
type Visual = keyof typeof VISUAIS;

const ICONES = {
    erro: { Icon: XCircle, cor: null, rotulo: 'Erro' }, // a cor é a do visual
    alerta: { Icon: AlertTriangle, cor: 'text-amber-600 dark:text-amber-400', rotulo: 'Alerta' },
    info: { Icon: Info, cor: 'text-muted-foreground', rotulo: 'Informação' },
} as const;

const Exemplos: FC<{ exemplos: Aviso['exemplos']; visual: Visual }> = ({ exemplos, visual }) => {
    const colunas = Object.keys(exemplos[0]);
    return (
        <div className="mt-2 max-h-64 overflow-auto rounded-md border">
            <table className={cn('w-full', VISUAIS[visual].tabela)}>
                <thead className="border-b bg-muted/50">
                    <tr>{colunas.map((c) => <th key={c} className="px-3 py-2 text-left font-medium">{c}</th>)}</tr>
                </thead>
                <tbody>
                    {exemplos.map((ex, i) => (
                        <tr key={i} className="border-b last:border-0">
                            {colunas.map((c) => <td key={c} className={cn('px-3 py-2', VISUAIS[visual].celula)}>{String(ex[c] ?? '-')}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

/** Os avisos sobre os dados, ou que não há nenhum problema. Enquanto carregam, nada. */
export const ListaDeAvisos: FC<{ escopo: EscopoAviso; id: number; visual?: Visual }> = ({ escopo, id, visual = 'cartao' }) => {
    const { data: avisos, isError } = useAvisos(escopo, id);
    // Só informativos não é problema: a faixa verde continua valendo.
    const semProblema = avisos?.every((a) => a.severidade === 'info');

    return (
        <div className="space-y-4">
            {isError && <p className={cn('text-sm', VISUAIS[visual].falha)}>Não foi possível carregar os avisos.</p>}
            {semProblema && (
                <p className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                    Nenhum problema encontrado nos dados
                </p>
            )}
            {avisos?.map((a) => {
                const { Icon, cor, rotulo } = ICONES[a.severidade];
                return (
                    <div key={a.id} className="flex items-start gap-3">
                        <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cor ?? VISUAIS[visual].erro)} aria-label={rotulo} />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm">{a.mensagem}</p>
                            {a.exemplos.length > 0 && (
                                <Collapsible>
                                    <CollapsibleTrigger className={cn('group mt-1 flex items-center gap-1 text-muted-foreground hover:text-foreground', VISUAIS[visual].botao)}>
                                        Ver {a.exemplos.length < a.quantidade ? `${a.exemplos.length} exemplos` : 'as linhas'}
                                        <ChevronDown className="h-3 w-3 transition-transform group-data-[state=open]:rotate-180" />
                                    </CollapsibleTrigger>
                                    <CollapsibleContent><Exemplos exemplos={a.exemplos} visual={visual} /></CollapsibleContent>
                                </Collapsible>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
