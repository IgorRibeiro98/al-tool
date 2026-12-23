import { useState } from 'react';
import type { FC } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getColunaValor, setColunaValor } from '@/services/baseService';

type ColunaValorCardProps = {
    baseId: number;
    tipo: BaseType;
    colunas: BaseColumn[];
};

/** Escolha da coluna de valor da base, de onde o app cria ABS e Inverter. */
const ColunaValorCard: FC<ColunaValorCardProps> = ({ baseId, tipo, colunas }) => {
    const queryClient = useQueryClient();
    const [escolhida, setEscolhida] = useState<string | null>(null);

    const query = useQuery({
        queryKey: ['bases', baseId, 'coluna-valor'],
        queryFn: async () => (await getColunaValor(baseId)).data,
    });
    const atual = query.data?.coluna ?? null;
    const selecionada = escolhida ?? atual;

    const mutation = useMutation({
        mutationFn: (coluna: string) => setColunaValor(baseId, coluna),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['bases', baseId] });
            setEscolhida(null);
            toast.success('Colunas ABS e Inverter criadas');
        },
        onError: (err) => {
            const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
            toast.error(msg || 'Falha ao definir a coluna de valor');
        },
    });

    const opcoes = colunas.filter((c) => !c.derivada);
    const porNome = new Map(opcoes.map((c) => [c.sqlite_name, c]));
    const sugeridas = (query.data?.sugestoes ?? []).flatMap((nome) => porNome.get(nome) ?? []);
    const demais = opcoes.filter((c) => !sugeridas.includes(c));
    const item = (c: BaseColumn) => (
        <SelectItem key={c.sqlite_name} value={c.sqlite_name}>{c.excel_name || c.sqlite_name}</SelectItem>
    );

    return (
        <Card>
            <CardHeader>
                <CardTitle>Coluna de valor</CardTitle>
                <CardDescription>
                    {tipo === 'CONTABIL'
                        ? 'O app cria ABS (valor sem sinal) e Inverter (valor original).'
                        : 'O app cria ABS (valor sem sinal) e Inverter (valor com o sinal trocado).'}
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {query.isSuccess && !atual && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
                        <span>
                            Escolha a coluna de valor para criar ABS e Inverter. Sem escolha, vale a coluna da
                            primeira conciliação.
                        </span>
                    </div>
                )}
                <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                        <Select value={selecionada ?? ''} onValueChange={setEscolhida} disabled={query.isLoading || mutation.isPending}>
                            <SelectTrigger aria-label="Coluna de valor">
                                <SelectValue placeholder="Selecione a coluna de valor" />
                            </SelectTrigger>
                            <SelectContent>
                                {sugeridas.length > 0 && (
                                    <SelectGroup>
                                        <SelectLabel>Sugestões</SelectLabel>
                                        {sugeridas.map(item)}
                                    </SelectGroup>
                                )}
                                <SelectGroup>
                                    <SelectLabel>{sugeridas.length > 0 ? 'Outras colunas' : 'Colunas'}</SelectLabel>
                                    {demais.map(item)}
                                </SelectGroup>
                            </SelectContent>
                        </Select>
                    </div>
                    <Button
                        onClick={() => selecionada && mutation.mutate(selecionada)}
                        disabled={!selecionada || selecionada === atual || mutation.isPending}
                    >
                        {mutation.isPending ? 'Criando...' : 'Salvar'}
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
};

export default ColunaValorCard;
