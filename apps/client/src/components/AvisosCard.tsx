import type { FC } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, XCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { fetchAvisos } from '@/services/avisosService';
import type { Aviso, EscopoAviso } from '@/services/avisosService';

const ICONES = {
    erro: { Icon: XCircle, cor: 'text-destructive', rotulo: 'Erro' },
    alerta: { Icon: AlertTriangle, cor: 'text-amber-600 dark:text-amber-400', rotulo: 'Alerta' },
    info: { Icon: Info, cor: 'text-muted-foreground', rotulo: 'Informação' },
} as const;

const Exemplos: FC<{ exemplos: Aviso['exemplos'] }> = ({ exemplos }) => {
    const colunas = Object.keys(exemplos[0]);
    return (
        <div className="mt-2 max-h-64 overflow-auto rounded-md border">
            <table className="w-full text-xs">
                <thead className="border-b bg-muted/50">
                    <tr>{colunas.map((c) => <th key={c} className="px-3 py-2 text-left font-medium">{c}</th>)}</tr>
                </thead>
                <tbody>
                    {exemplos.map((ex, i) => (
                        <tr key={i} className="border-b last:border-0">
                            {colunas.map((c) => <td key={c} className="px-3 py-2 font-mono">{String(ex[c] ?? '-')}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

const AvisosCard: FC<{ escopo: EscopoAviso; id: number }> = ({ escopo, id }) => {
    const { data: avisos, isError } = useQuery({
        queryKey: ['avisos', escopo, id],
        queryFn: () => fetchAvisos(escopo, id),
    });

    if (!avisos && !isError) return null;
    // Só informativos não é problema: a faixa verde continua valendo.
    const semProblema = avisos?.every((a) => a.severidade === 'info');

    return (
        <Card>
            <CardHeader>
                <CardTitle>Avisos sobre os dados</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                {isError && <p className="text-sm text-destructive">Não foi possível carregar os avisos.</p>}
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
                            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cor}`} aria-label={rotulo} />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm">{a.mensagem}</p>
                                {a.exemplos.length > 0 && (
                                    <Collapsible>
                                        <CollapsibleTrigger className="group mt-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                                            Ver {a.exemplos.length < a.quantidade ? `${a.exemplos.length} exemplos` : 'as linhas'}
                                            <ChevronDown className="h-3 w-3 transition-transform group-data-[state=open]:rotate-180" />
                                        </CollapsibleTrigger>
                                        <CollapsibleContent><Exemplos exemplos={a.exemplos} /></CollapsibleContent>
                                    </Collapsible>
                                )}
                            </div>
                        </div>
                    );
                })}
            </CardContent>
        </Card>
    );
};

export default AvisosCard;
