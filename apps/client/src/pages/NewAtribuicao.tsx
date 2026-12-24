import { useState, useEffect, useMemo } from 'react';
import type { FC } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRightLeft, ChevronUp, ChevronDown, X, Loader2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { useBasesQuery, useBaseColumnsQuery } from '@/hooks/useBases';
import * as atribuicaoService from '@/services/atribuicaoService';
import { fetchKeysPairs } from '@/services/keysPairsService';

const MESSAGES = {
    SELECT_ORIGEM_DESTINO: 'Selecione origem e destino',
    DIFFERENT_TYPES: 'Origem e destino devem ser de tipos diferentes',
    SELECT_KEY: 'Selecione pelo menos uma chave',
    SELECT_COLUMN: 'Selecione pelo menos uma coluna para importar',
    CREATE_SUCCESS: 'Atribuição criada com sucesso!',
    CREATE_FAIL: 'Falha ao criar atribuição',
} as const;

type KeysPair = {
    id: number;
    nome: string;
    contabil_key?: { nome: string } | null;
    fiscal_key?: { nome: string } | null;
};

const NewAtribuicao: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [nome, setNome] = useState('');
    const [baseOrigemId, setBaseOrigemId] = useState<number | null>(null);
    const [baseDestinoId, setBaseDestinoId] = useState<number | null>(null);
    const [modeWrite, setModeWrite] = useState<'OVERWRITE' | 'ONLY_EMPTY'>('OVERWRITE');
    const [updateOriginalBase, setUpdateOriginalBase] = useState(true);  // default true
    const [selectedColumns, setSelectedColumns] = useState<string[]>([]);
    const [selectedKeys, setSelectedKeys] = useState<Array<{ keysPairId: number; keyIdentifier: string }>>([]);

    // Load bases
    const basesQuery = useBasesQuery();
    const bases = useMemo(
        () => (basesQuery.data ?? []).filter((b) => ['FISCAL', 'CONTABIL'].includes((b.tipo || '').toUpperCase())),
        [basesQuery.data]
    );

    useEffect(() => {
        if (basesQuery.isError) console.error('Failed to load bases', basesQuery.error);
    }, [basesQuery.isError, basesQuery.error]);

    // Load keys pairs
    const keysPairsQuery = useQuery<KeysPair[]>({
        queryKey: ['keysPairs'],
        queryFn: async () => (await fetchKeysPairs()).data?.data ?? [],
    });
    const keysPairs = keysPairsQuery.data ?? [];

    useEffect(() => {
        if (keysPairsQuery.isError) console.error('Failed to load keys pairs', keysPairsQuery.error);
    }, [keysPairsQuery.isError, keysPairsQuery.error]);

    // Load origem columns when origem changes (cacheadas por base)
    const origemColumnsQuery = useBaseColumnsQuery(baseOrigemId);
    const origemColumns = origemColumnsQuery.data ?? [];
    const loadingColumns = origemColumnsQuery.isLoading;

    useEffect(() => {
        if (origemColumnsQuery.isError) console.error('Failed to load columns', origemColumnsQuery.error);
    }, [origemColumnsQuery.isError, origemColumnsQuery.error]);

    // Validate base types
    const baseOrigem = bases.find(b => b.id === baseOrigemId);
    const baseDestino = bases.find(b => b.id === baseDestinoId);
    const isValidTypes = baseOrigem && baseDestino && baseOrigem.tipo !== baseDestino.tipo;

    const handleAddKey = (keysPairId: number) => {
        if (selectedKeys.some(k => k.keysPairId === keysPairId)) return;
        const idx = selectedKeys.length + 1;
        setSelectedKeys([...selectedKeys, { keysPairId, keyIdentifier: `CHAVE_${idx}` }]);
    };

    const handleRemoveKey = (keysPairId: number) => {
        const updated = selectedKeys.filter(k => k.keysPairId !== keysPairId);
        // Re-index
        setSelectedKeys(updated.map((k, i) => ({ ...k, keyIdentifier: `CHAVE_${i + 1}` })));
    };

    const handleMoveKey = (index: number, direction: 'up' | 'down') => {
        const newIndex = direction === 'up' ? index - 1 : index + 1;
        if (newIndex < 0 || newIndex >= selectedKeys.length) return;
        const updated = [...selectedKeys];
        [updated[index], updated[newIndex]] = [updated[newIndex], updated[index]];
        // Re-index
        setSelectedKeys(updated.map((k, i) => ({ ...k, keyIdentifier: `CHAVE_${i + 1}` })));
    };

    const toggleColumn = (colName: string) => {
        if (selectedColumns.includes(colName)) {
            setSelectedColumns(selectedColumns.filter(c => c !== colName));
        } else {
            setSelectedColumns([...selectedColumns, colName]);
        }
    };

    const createMutation = useMutation({
        mutationFn: (payload: Parameters<typeof atribuicaoService.createRun>[0]) => atribuicaoService.createRun(payload),
        onSuccess: async (res) => {
            await queryClient.invalidateQueries({ queryKey: ['atribuicoes'] });
            toast.success(MESSAGES.CREATE_SUCCESS);
            navigate(`/atribuicoes/${res.data.id}`);
        },
        onError: (err: unknown) => {
            const e = err as { response?: { data?: { error?: string } }; message?: string };
            console.error('Failed to create run', err);
            toast.error(e?.response?.data?.error || MESSAGES.CREATE_FAIL);
        },
    });
    const submitting = createMutation.isPending;

    const handleSubmit = () => {
        if (!baseOrigemId || !baseDestinoId) {
            toast.error(MESSAGES.SELECT_ORIGEM_DESTINO);
            return;
        }
        if (!isValidTypes) {
            toast.error(MESSAGES.DIFFERENT_TYPES);
            return;
        }
        if (selectedKeys.length === 0) {
            toast.error(MESSAGES.SELECT_KEY);
            return;
        }
        if (selectedColumns.length === 0) {
            toast.error(MESSAGES.SELECT_COLUMN);
            return;
        }

        createMutation.mutate({
            nome: nome || undefined,
            baseOrigemId,
            baseDestinoId,
            modeWrite,
            updateOriginalBase,
            selectedColumns,
            keysPairs: selectedKeys.map((k, i) => ({
                keysPairId: k.keysPairId,
                keyIdentifier: k.keyIdentifier,
                ordem: i,
            })),
        });
    };

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => navigate('/atribuicoes')} aria-label="Voltar">
                    <ArrowLeft className="h-5 w-5" />
                </Button>
                <div className="flex items-center gap-3">
                    <ArrowRightLeft className="h-8 w-8 text-primary" />
                    <h1 className="text-2xl font-bold">Nova Atribuição</h1>
                </div>
                {/* Submit */}
                <div className="flex justify-end gap-4 ml-auto">
                    <Button variant="outline" onClick={() => navigate('/atribuicoes')}>
                        Cancelar
                    </Button>
                    <Button onClick={handleSubmit} disabled={submitting || !isValidTypes || selectedKeys.length === 0 || selectedColumns.length === 0}>
                        {submitting ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Criando...
                            </>
                        ) : (
                            'Criar Atribuição'
                        )}
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left Column - Configuration */}
                <div className="space-y-6">
                    {/* Basic Info */}
                    <Card>
                        <CardHeader>
                            <CardTitle>Informações Básicas</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div>
                                <Label htmlFor="nome">Nome (opcional)</Label>
                                <Input
                                    id="nome"
                                    value={nome}
                                    onChange={(e) => setNome(e.target.value)}
                                    placeholder="Ex: Atribuição Dezembro 2024"
                                />
                            </div>
                        </CardContent>
                    </Card>

                    {/* Bases Selection */}
                    <Card>
                        <CardHeader>
                            <CardTitle>Seleção de Bases</CardTitle>
                            <CardDescription>Selecione a base de origem (dados a importar) e destino (receberá os dados)</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div>
                                <Label htmlFor="base-origem">Base Origem</Label>
                                <Select
                                    value={baseOrigemId?.toString() || ''}
                                    onValueChange={(v) => setBaseOrigemId(Number(v))}
                                >
                                    <SelectTrigger id="base-origem">
                                        <SelectValue placeholder="Selecione a base de origem" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {bases.map((b) => (
                                            <SelectItem
                                                key={b.id}
                                                value={b.id.toString()}
                                                disabled={b.id === baseDestinoId}
                                            >
                                                {b.nome} ({b.tipo})
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div>
                                <Label htmlFor="base-destino">Base Destino</Label>
                                <Select
                                    value={baseDestinoId?.toString() || ''}
                                    onValueChange={(v) => setBaseDestinoId(Number(v))}
                                >
                                    <SelectTrigger id="base-destino">
                                        <SelectValue placeholder="Selecione a base de destino" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {bases.map((b) => (
                                            <SelectItem
                                                key={b.id}
                                                value={b.id.toString()}
                                                disabled={b.id === baseOrigemId}
                                            >
                                                {b.nome} ({b.tipo})
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            {baseOrigemId && baseDestinoId && !isValidTypes && (
                                <p className="text-sm text-destructive">
                                    ⚠️ Origem e destino devem ser de tipos diferentes (FISCAL ↔ CONTABIL)
                                </p>
                            )}
                            {isValidTypes && (
                                <p className="text-sm text-success">
                                    ✓ {baseOrigem?.tipo} → {baseDestino?.tipo}
                                </p>
                            )}
                        </CardContent>
                    </Card>

                    {/* Write Mode */}
                    <Card>
                        <CardHeader>
                            <CardTitle>Modo de Escrita</CardTitle>
                            <CardDescription>Define como os valores importados serão escritos no destino</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="font-medium">Somente se vazio</p>
                                    <p className="text-sm text-muted-foreground">
                                        {modeWrite === 'ONLY_EMPTY'
                                            ? 'Importa apenas para células vazias no destino. Zero conta como vazio.'
                                            : 'Sobrescreve os valores no destino. Se a origem não tem valor, o destino é mantido.'}
                                    </p>
                                </div>
                                <Switch
                                    checked={modeWrite === 'ONLY_EMPTY'}
                                    onCheckedChange={(checked) => setModeWrite(checked ? 'ONLY_EMPTY' : 'OVERWRITE')}
                                />
                            </div>
                            <div className="flex items-center justify-between pt-2 border-t">
                                <div>
                                    <p className="font-medium">Alterar base de destino original</p>
                                    <p className="text-sm text-muted-foreground">
                                        {updateOriginalBase
                                            ? 'As colunas selecionadas serão adicionadas/atualizadas diretamente na base de destino'
                                            : 'Apenas a tabela de resultado será criada, a base original não será modificada'}
                                    </p>
                                </div>
                                <Switch
                                    checked={updateOriginalBase}
                                    onCheckedChange={setUpdateOriginalBase}
                                />
                            </div>
                        </CardContent>
                    </Card>
                </div>

                {/* Right Column - Keys and Columns */}
                <div className="space-y-6">
                    {/* Keys Selection */}
                    <Card>
                        <CardHeader>
                            <CardTitle>Chaves de Correspondência</CardTitle>
                            <CardDescription>Selecione e ordene as chaves por prioridade (primeira que corresponder vence)</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            {/* Selected keys with ordering */}
                            {selectedKeys.length > 0 && (
                                <div className="space-y-2 mb-4">
                                    <Label>Chaves selecionadas (em ordem de prioridade)</Label>
                                    {selectedKeys.map((sk, idx) => {
                                        const pair = keysPairs.find(kp => kp.id === sk.keysPairId);
                                        return (
                                            <div key={sk.keysPairId} className="flex items-center gap-2 p-2 border rounded-md bg-muted/50">
                                                <Badge variant="outline">{sk.keyIdentifier}</Badge>
                                                <span className="flex-1 text-sm">{pair?.nome || `Par ${sk.keysPairId}`}</span>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => handleMoveKey(idx, 'up')}
                                                    disabled={idx === 0}
                                                    aria-label="Mover para cima"
                                                >
                                                    <ChevronUp className="h-4 w-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => handleMoveKey(idx, 'down')}
                                                    disabled={idx === selectedKeys.length - 1}
                                                    aria-label="Mover para baixo"
                                                >
                                                    <ChevronDown className="h-4 w-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => handleRemoveKey(sk.keysPairId)}
                                                    aria-label="Remover chave"
                                                >
                                                    <X className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {/* Available keys */}
                            <div>
                                <Label>Adicionar chave</Label>
                                <Select onValueChange={(v) => handleAddKey(Number(v))}>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Selecione uma chave para adicionar" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {keysPairs
                                            .filter(kp => !selectedKeys.some(sk => sk.keysPairId === kp.id))
                                            .map((kp) => (
                                                <SelectItem key={kp.id} value={kp.id.toString()}>
                                                    {kp.nome}
                                                </SelectItem>
                                            ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </CardContent>
                    </Card>

                    {/* Columns Selection */}
                    <Card>
                        <CardHeader>
                            <CardTitle>Colunas a Importar</CardTitle>
                            <CardDescription>Selecione as colunas da origem que serão importadas para o destino</CardDescription>
                        </CardHeader>
                        <CardContent>
                            {!baseOrigemId ? (
                                <p className="text-sm text-muted-foreground">Selecione a base de origem primeiro</p>
                            ) : loadingColumns ? (
                                <p className="text-sm text-muted-foreground">Carregando colunas...</p>
                            ) : origemColumns.length === 0 ? (
                                <p className="text-sm text-muted-foreground">Nenhuma coluna encontrada</p>
                            ) : (
                                <div className="max-h-64 overflow-y-auto space-y-2">
                                    {origemColumns.map((col, idx) => {
                                        const colKey = col.sqlite_name || `col_${idx}`;
                                        const colLabel = col.excel_name || colKey;
                                        const checkboxId = `col-${idx}-${colKey}`;
                                        return (
                                            <div
                                                key={`${idx}-${colKey}`}
                                                className={`flex items-center gap-2 p-2 border rounded-md transition-colors ${selectedColumns.includes(colKey)
                                                    ? 'bg-primary/10 border-primary'
                                                    : 'hover:bg-muted'
                                                    }`}
                                            >
                                                <Checkbox
                                                    id={checkboxId}
                                                    checked={selectedColumns.includes(colKey)}
                                                    onCheckedChange={() => toggleColumn(colKey)}
                                                />
                                                <Label
                                                    htmlFor={checkboxId}
                                                    className="flex-1 cursor-pointer text-sm font-normal"
                                                >
                                                    {colLabel}
                                                </Label>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                            {selectedColumns.length > 0 && (
                                <p className="text-sm text-muted-foreground mt-2">
                                    {selectedColumns.length} coluna(s) selecionada(s)
                                </p>
                            )}
                        </CardContent>
                    </Card>
                </div>


            </div>
        </div>
    );
};

export default NewAtribuicao;
