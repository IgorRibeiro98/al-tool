import { useMemo, useState, useCallback, useEffect } from "react";
import type { FC } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { z } from 'zod';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from "sonner";
import { ArrowLeft, Plus, Trash2, Upload, Loader2 } from "lucide-react";
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createBases, fetchBaseSubtypes, fetchBases as fetchBasesApi } from '@/services/baseService';
import { basesQueryKey } from '@/hooks/useBases';
import { pegarArquivos } from '@/lib/arquivosPendentes';

const MESSAGES = {
    CREATE_SUCCESS: (count: number) => `${count} base(s) cadastrada(s) com sucesso!`,
    CREATE_FAIL: 'Erro ao cadastrar base',
} as const;

const baseSchema = z.object({
    tipo: z.enum(['CONTABIL', 'FISCAL'], { required_error: 'Tipo é obrigatório' }),
    nome: z.string().min(1, { message: 'Nome é obrigatório' }),
    periodo: z.string().min(1, { message: 'Período é obrigatório' }),
    arquivo: z.instanceof(File, { message: 'Arquivo é obrigatório' }),
    subtype: z.string().optional(),
    reference_base_id: z.number().int().positive().optional(),
    header_linha_inicial: z.preprocess((val) => {
        if (typeof val === 'string') {
            const s = val.trim();
            if (s === '') return undefined;
            const n = Number(s);
            return Number.isNaN(n) ? val : n;
        }
        return val;
    }, z.number().min(1).default(1)),
    header_coluna_inicial_letter: z.string().min(1).default('A'),
});

const schema = z.object({
    bases: z.array(baseSchema).min(1, { message: 'Adicione pelo menos uma base' }),
});

type FormValues = z.infer<typeof schema>;

const ACCEPTED_FORMATS = ['.xlsx', '.xls', '.xlsb', '.csv', '.txt'] as const;

/** O app lê este tipo de arquivo; se não lê, a pessoa fica sabendo. */
function aceita(arquivo: File): boolean {
    const nome = arquivo.name.toLowerCase();
    if (ACCEPTED_FORMATS.some((ext) => nome.endsWith(ext))) return true;
    toast.error(nome.endsWith('.pdf')
        ? 'PDF não é aceito. Exporte o relatório em Excel ou TXT.'
        : `Formato de arquivo não suportado. Formatos aceitos: ${ACCEPTED_FORMATS.join(', ')}`);
    return false;
}

type ReferenceBase = {
    id: number;
    nome?: string | null;
    header_coluna_inicial?: number | null;
    header_linha_inicial?: number | null;
};

const referencePairKey = (tipo: string, subtype: string) => `${tipo}|||${subtype}`;

const NewBase: FC = () => {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [draggingIndex, setDraggingIndex] = useState<number | null>(null);

    const [endereco] = useSearchParams();
    const lado = endereco.get('lado');
    const form = useForm<FormValues>({
        resolver: zodResolver(schema),
        defaultValues: {
            bases: [{
                tipo: (lado === 'CONTABIL' || lado === 'FISCAL' ? lado : undefined) as FormValues['bases'][number]['tipo'],
                nome: '',
                periodo: endereco.get('periodo') ?? '',
                arquivo: undefined as unknown as File,
                header_linha_inicial: 1,
                header_coluna_inicial_letter: 'A',
            }],
        },
    });

    const { control, watch, setValue, getValues } = form;
    const { fields, append, remove, replace } = useFieldArray({ name: 'bases', control });

    // Num efeito, e não no valor inicial: eles são entregues uma vez, e o StrictMode calcula o valor inicial duas.
    useEffect(() => {
        const soltos = pegarArquivos()?.arquivos.filter(aceita) ?? [];
        if (soltos.length === 0) return;
        const [cartao] = getValues('bases');
        replace(soltos.map((arquivo) => ({ ...cartao, arquivo, nome: arquivo.name.replace(/\.[^.]+$/, '') })));
    }, [getValues, replace]);
    const baseValues = watch('bases');

    // Sem useMemo sobre `baseValues`: o watch() devolve sempre o mesmo array, alterado por dentro,
    // então o memo nunca recalcularia (o nome do arquivo e as bases de referência não apareciam).
    const selectedFiles = baseValues?.map((base) => base?.arquivo) ?? [];

    const acceptMime = useMemo(() => ACCEPTED_FORMATS, []);

    const renderFileInfo = (index: number) => {
        const currentFile = selectedFiles[index] as File | undefined;
        if (currentFile) {
            return <p className="text-sm font-medium">{currentFile.name}</p>;
        }
        return (
            <>
                <p className="text-sm font-medium">Clique ou arraste um arquivo</p>
                <p className="text-xs text-muted-foreground mt-1">Formatos aceitos: {ACCEPTED_FORMATS.join(', ')}</p>
            </>
        );
    };

    const addBaseRow = useCallback(() => {
        append({
            tipo: undefined as unknown as FormValues['bases'][number]['tipo'],
            nome: '',
            periodo: '',
            arquivo: undefined as unknown as File,
            header_linha_inicial: 1,
            header_coluna_inicial_letter: 'A',
        });
    }, [append]);

    const letterToNumber = useCallback((l: string) => {
        if (!l) return 1;
        const base = 'A'.charCodeAt(0);
        const c = String(l).toUpperCase().charCodeAt(0);
        if (Number.isNaN(c)) return 1;
        if (c < base) return 1;
        if (c > 'Z'.charCodeAt(0)) return 1;
        return c - base + 1;
    }, []);

    const numberToLetter = useCallback((n: number) => {
        if (!n || n < 1) return 'A';
        const base = 'A'.charCodeAt(0);
        return String.fromCharCode(base + n - 1);
    }, [])

    // Subtipos disponíveis (carregados uma vez, com cache).
    const subtypesQuery = useQuery<Array<{ id?: number; name: string }>>({
        queryKey: ['baseSubtypes'],
        queryFn: async () => (await fetchBaseSubtypes()).data?.data ?? [],
    });
    const subtypesList = subtypesQuery.data ?? [];

    useEffect(() => {
        if (subtypesQuery.isError) {
            toast.error('Falha ao carregar subtipos');
        }
    }, [subtypesQuery.isError]);

    // Pares únicos tipo+subtipo preenchidos nas linhas do formulário.
    const referencePairs: Array<{ tipo: string; subtype: string }> = [];
    const seenPairs = new Set<string>();
    (baseValues ?? []).forEach((b) => {
        if (b?.tipo && b?.subtype) {
            const key = referencePairKey(b.tipo, b.subtype);
            if (!seenPairs.has(key)) {
                seenPairs.add(key);
                referencePairs.push({ tipo: b.tipo, subtype: b.subtype });
            }
        }
    });

    // Bases de referência por par tipo+subtipo: uma query por par, disparada automaticamente
    // quando ambos os campos estão preenchidos (substitui o fetch manual com cache local).
    const referenceBases = useQueries({
        queries: referencePairs.map(({ tipo, subtype }) => ({
            queryKey: ['bases', 'reference', tipo, subtype] as const,
            queryFn: async () => ((await fetchBasesApi({ tipo, subtype, pageSize: 200 })).data?.data ?? []) as ReferenceBase[],
        })),
        combine: (results) => ({
            map: results.reduce<Record<string, ReferenceBase[]>>((acc, r, i) => {
                const { tipo, subtype } = referencePairs[i];
                acc[referencePairKey(tipo, subtype)] = r.data ?? [];
                return acc;
            }, {}),
            hasError: results.some((r) => r.isError),
        }),
    });
    const referenceBasesMap = referenceBases.map;

    useEffect(() => {
        if (referenceBases.hasError) {
            toast.error('Falha ao carregar bases de referência');
        }
    }, [referenceBases.hasError]);

    const createBasesMutation = useMutation({
        mutationFn: (fd: FormData) => createBases(fd),
        onSuccess: (resp) => {
            const createdList: Base[] = resp?.data?.data ?? resp?.data ?? [];
            const total = Array.isArray(createdList) ? createdList.length : 1;
            toast.success(MESSAGES.CREATE_SUCCESS(total));
            queryClient.invalidateQueries({ queryKey: basesQueryKey });
            navigate('/bases');
        },
        onError: (err: unknown) => {
            const e = err as { response?: { data?: { error?: string } }; message?: string };
            console.error('create base failed', err);
            toast.error(e?.response?.data?.error || e?.message || MESSAGES.CREATE_FAIL);
        },
    });
    const submitting = createBasesMutation.isPending;
    const { mutate: createBasesMutate } = createBasesMutation;

    const onSubmit = useCallback((values: FormValues) => {
        const fd = new FormData();
        values.bases.forEach((base) => {
            fd.append('tipo', base.tipo);
            fd.append('nome', base.nome);
            fd.append('periodo', base.periodo || '');
            fd.append('subtype', base.subtype || '');
            fd.append('reference_base_id', base.reference_base_id ? String(base.reference_base_id) : '');
            fd.append('arquivo', base.arquivo as File);
            fd.append('header_linha_inicial', String(base.header_linha_inicial ?? 1));
            fd.append('header_coluna_inicial', String(letterToNumber(base.header_coluna_inicial_letter || 'A')));
        });
        createBasesMutate(fd);
    }, [createBasesMutate, letterToNumber]);

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Button variant="ghost" size="icon" onClick={() => navigate("/bases")}>
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div>
                    <h1 className="text-3xl font-bold">Nova Base</h1>
                    <p className="text-muted-foreground">Adicione uma nova base contábil ou fiscal</p>
                </div>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>Informações das Bases</CardTitle>
                </CardHeader>
                <CardContent>
                    <Form {...form}>
                        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                            {fields.map((field, index) => (
                                <div key={field.id} className="rounded-lg border p-4 space-y-4">
                                    <div className="flex items-center justify-between">
                                        <h3 className="font-semibold">Base #{index + 1}</h3>
                                        {fields.length > 1 && (
                                            <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)}>
                                                <Trash2 className="h-4 w-4 mr-1" /> Remover
                                            </Button>
                                        )}
                                    </div>

                                    <FormField
                                        control={control}
                                        name={`bases.${index}.tipo` as const}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Tipo *</FormLabel>
                                                <FormControl>
                                                    <Select
                                                        value={field.value ?? ''}
                                                        onValueChange={(v) => field.onChange(v || undefined)}
                                                    >
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Selecione o tipo" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="CONTABIL">CONTÁBIL</SelectItem>
                                                            <SelectItem value="FISCAL">FISCAL</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <FormField
                                        control={control}
                                        name={`bases.${index}.nome` as const}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Nome *</FormLabel>
                                                <FormControl>
                                                    <Input
                                                        placeholder="Ex: Base Contábil Janeiro"
                                                        value={field.value ?? ''}
                                                        onChange={(e) => field.onChange(e.target.value)}
                                                    />
                                                </FormControl>
                                                <FormDescription>Nome identificador da base</FormDescription>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <FormField
                                        control={control}
                                        name={`bases.${index}.subtype` as const}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Subtipo (opcional)</FormLabel>
                                                <FormControl>
                                                    <Select
                                                        value={field.value ?? ''}
                                                        onValueChange={(v) => field.onChange(v || undefined)}
                                                    >
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Selecione um subtipo (opcional)" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {(subtypesList || []).map((s) => (
                                                                <SelectItem key={s.id ?? s.name} value={s.name}>{s.name}</SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                </FormControl>
                                                <FormDescription>Escolha um subtipo pré-criado</FormDescription>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <FormField
                                        control={control}
                                        name={`bases.${index}.reference_base_id` as const}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Base de referência (opcional)</FormLabel>
                                                <FormControl>
                                                    <Select
                                                        value={field.value ? String(field.value) : ''}
                                                        onValueChange={(v) => {
                                                            const id = v ? Number(v) : undefined;
                                                            field.onChange(id);

                                                            if (id) {
                                                                const key = `${baseValues?.[index]?.tipo}|||${baseValues?.[index]?.subtype}`;
                                                                const candidates = referenceBasesMap[key] || [];
                                                                const selected = candidates.find((b) => String(b.id) === String(id));
                                                                if (selected) {
                                                                    if (selected.header_coluna_inicial) {
                                                                        setValue(`bases.${index}.header_coluna_inicial_letter`, numberToLetter(selected.header_coluna_inicial));
                                                                    }
                                                                    if (selected.header_linha_inicial != null) {
                                                                        setValue(`bases.${index}.header_linha_inicial`, selected.header_linha_inicial);
                                                                    }
                                                                }
                                                            }
                                                        }}
                                                    >
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Selecione uma base de referência" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {(referenceBasesMap[`${baseValues?.[index]?.tipo}|||${baseValues?.[index]?.subtype}`] || []).map((bRef) => (
                                                                <SelectItem key={bRef.id} value={String(bRef.id)}>{bRef.nome}</SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                </FormControl>
                                                <FormDescription>Copiar flags monetárias dessa base após ingestão (opcional)</FormDescription>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <FormField
                                        control={control}
                                        name={`bases.${index}.periodo` as const}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Período *</FormLabel>
                                                <FormControl>
                                                    <Input placeholder="Ex: 01/2024" value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value)} />
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <FormField
                                        control={control}
                                        name={`bases.${index}.arquivo` as const}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>Arquivo *</FormLabel>
                                                <FormControl>
                                                    <div
                                                        className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors cursor-pointer ${draggingIndex === index ? 'border-primary bg-primary/5' : 'hover:border-primary'}`}
                                                        onDragOver={(e) => { e.preventDefault(); setDraggingIndex(index); }}
                                                        onDragLeave={() => setDraggingIndex((prev) => (prev === index ? null : prev))}
                                                        onDrop={(e) => {
                                                            e.preventDefault();
                                                            setDraggingIndex(null);
                                                            const f = e.dataTransfer?.files?.[0];
                                                            if (!f) return;
                                                            if (aceita(f)) field.onChange(f);
                                                        }}
                                                    >
                                                        <input
                                                            type="file"
                                                            id={`arquivo-${index}`}
                                                            className="hidden"
                                                            onChange={(e) => {
                                                                const f = e.target.files && e.target.files[0];
                                                                if (f) field.onChange(f);
                                                            }}
                                                            accept={acceptMime.join(',')}
                                                        />
                                                        <label htmlFor={`arquivo-${index}`} className="cursor-pointer">
                                                            <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
                                                            {renderFileInfo(index)}
                                                        </label>
                                                    </div>
                                                </FormControl>
                                                <FormDescription>Use um arquivo Excel, CSV ou TXT</FormDescription>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />

                                    <div className="grid grid-cols-2 gap-4">
                                        <div>
                                            <FormField
                                                control={control}
                                                name={`bases.${index}.header_coluna_inicial_letter` as const}
                                                render={({ field }) => (
                                                    <FormItem>
                                                        <FormLabel>Coluna inicial do cabeçalho</FormLabel>
                                                        <FormControl>
                                                            <Select value={field.value ?? ''} onValueChange={(v) => field.onChange(v || undefined)}>
                                                                <SelectTrigger>
                                                                    <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {Array.from({ length: 26 }).map((_, i) => {
                                                                        const letter = String.fromCharCode('A'.charCodeAt(0) + i);
                                                                        return <SelectItem key={letter} value={letter}>{letter}</SelectItem>;
                                                                    })}
                                                                </SelectContent>
                                                            </Select>
                                                        </FormControl>
                                                        <FormMessage />
                                                    </FormItem>
                                                )}
                                            />
                                        </div>
                                        <div>
                                            <FormField
                                                control={control}
                                                name={`bases.${index}.header_linha_inicial` as const}
                                                render={({ field }) => (
                                                    <FormItem>
                                                        <FormLabel>Linha inicial do cabeçalho</FormLabel>
                                                        <FormControl>
                                                            <Input
                                                                type="text"
                                                                value={field.value == null ? '' : String(field.value)}
                                                                onFocus={(e) => {
                                                                    (e.target as HTMLInputElement).select();
                                                                }}
                                                                onChange={(e) => {
                                                                    (field.onChange as (value: unknown) => void)(e.target.value);
                                                                }}
                                                                onBlur={() => {
                                                                    const v = field.value as unknown;
                                                                    if (v == null || String(v).trim() === '') {
                                                                        (field.onChange as (value: unknown) => void)('1');
                                                                    }
                                                                }}
                                                            />
                                                        </FormControl>
                                                        <FormMessage />
                                                    </FormItem>
                                                )}
                                            />
                                        </div>
                                    </div>
                                </div>
                            ))}

                            <Button type="button" variant="secondary" onClick={addBaseRow} className="w-full" disabled={submitting}>
                                <Plus className="h-4 w-4 mr-2" /> Adicionar outra base
                            </Button>

                            <div className="flex gap-3 justify-end">
                                <Button type="button" variant="outline" onClick={() => navigate("/bases")}>
                                    Cancelar
                                </Button>
                                <Button type="submit" disabled={submitting}>
                                    {submitting ? (
                                        <>
                                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                            Enviando...
                                        </>
                                    ) : (
                                        'Salvar Bases'
                                    )}
                                </Button>
                            </div>
                        </form>
                    </Form>
                </CardContent>
            </Card>
        </div>
    );
};

export default NewBase;
