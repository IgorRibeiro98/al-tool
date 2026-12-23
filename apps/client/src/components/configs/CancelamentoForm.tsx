import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { useEffect } from "react";
import type { FC } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";
import { useBasesQuery, useBaseColumnsQuery } from "@/hooks/useBases";
import { mapColumns } from "@/lib/columns";

const MSG_LOAD_BASES_FAIL = "Falha ao carregar bases";
const MSG_LOAD_COLS_FAIL = "Falha ao carregar colunas da base";

const cancelamentoFormSchema = z.object({
    nome: z.string().min(1, "Nome é obrigatório"),
    coluna: z.string().min(1, "Coluna é obrigatória"),
    valorCancelado: z.string().min(1, "Valor cancelado é obrigatório"),
    valorNaoCancelado: z.string().min(1, "Valor não cancelado é obrigatório"),
    baseId: z.string().min(1, "Base é obrigatória"),
    ativa: z.boolean().default(true),
});

export type CancelamentoFormValues = z.infer<typeof cancelamentoFormSchema>;

const cancelamentoFormEmptyValues: CancelamentoFormValues = {
    nome: "",
    coluna: "",
    valorCancelado: "",
    valorNaoCancelado: "",
    baseId: "",
    ativa: true,
};

type CancelamentoFormProps = {
    mode: "create" | "edit";
    defaultValues?: CancelamentoFormValues;
    onSubmit: (values: CancelamentoFormValues) => void | Promise<void>;
    submitting: boolean;
    onCancel: () => void;
    /** Renderiza o botão "Excluir" (modo edit). */
    onDelete?: () => void;
};

/**
 * Formulário único de configuração de cancelamento, compartilhado entre as
 * páginas New e Edit. Colunas são carregadas via react-query conforme a base
 * selecionada; os campos de coluna só são limpos em troca de base feita pelo
 * usuário (a carga inicial dos defaultValues não dispara limpeza).
 */
export const CancelamentoForm: FC<CancelamentoFormProps> = ({ mode, defaultValues, onSubmit, submitting, onCancel, onDelete }) => {
    const form = useForm<CancelamentoFormValues>({
        resolver: zodResolver(cancelamentoFormSchema),
        defaultValues: defaultValues ?? cancelamentoFormEmptyValues,
    });

    const selectedBaseId = useWatch({ control: form.control, name: "baseId" });

    const basesQuery = useBasesQuery();
    const columnsQuery = useBaseColumnsQuery(selectedBaseId ? Number(selectedBaseId) : undefined);
    const bases = basesQuery.data ?? [];
    const columns = mapColumns(columnsQuery.data ?? []).filter((c) => Boolean(c.sqlite));

    useEffect(() => {
        if (basesQuery.isError) toast.error(MSG_LOAD_BASES_FAIL);
    }, [basesQuery.isError]);

    useEffect(() => {
        if (columnsQuery.isError) toast.error(MSG_LOAD_COLS_FAIL);
    }, [columnsQuery.isError]);

    return (
        <Card>
            <CardHeader>
                <CardTitle>Informações da Configuração</CardTitle>
            </CardHeader>
            <CardContent>
                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
                        <FormField
                            control={form.control}
                            name="nome"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Nome da Configuração</FormLabel>
                                    <FormControl>
                                        <Input placeholder="Ex: Config Cancelamento Principal" {...field} />
                                    </FormControl>
                                    <FormDescription>Nome identificador da configuração</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <FormField
                            control={form.control}
                            name="baseId"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Base Associada</FormLabel>
                                    <FormControl>
                                        <Select
                                            onValueChange={(value) => {
                                                field.onChange(value);
                                                // troca de base feita pelo usuário: limpa a coluna selecionada
                                                form.setValue("coluna", "");
                                            }}
                                            value={field.value}
                                        >
                                            <SelectTrigger>
                                                <SelectValue placeholder="Selecione a base" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {bases.map((base) => (
                                                    <SelectItem key={String(base.id)} value={String(base.id)}>
                                                        {base.nome}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </FormControl>
                                    <FormDescription>Base onde a configuração será aplicada</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <FormField
                            control={form.control}
                            name="coluna"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Coluna Indicadora</FormLabel>
                                    {columns.length > 0 ? (
                                        <FormControl>
                                            <Select onValueChange={field.onChange} value={field.value}>
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Selecione a coluna" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {columns.map((c) => (
                                                        <SelectItem key={c.index ?? c.sqlite ?? ""} value={c.sqlite ?? ""}>
                                                            {c.excel}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </FormControl>
                                    ) : (
                                        <FormControl>
                                            <Input placeholder={"Escolha uma base para carregar colunas"} {...field} />
                                        </FormControl>
                                    )}
                                    <FormDescription>Nome da coluna que indica cancelamento (autocomplete baseado na base selecionada)</FormDescription>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <FormField
                                control={form.control}
                                name="valorCancelado"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Valor para Cancelado</FormLabel>
                                        <FormControl>
                                            <Input placeholder="Ex: S, Sim" {...field} />
                                        </FormControl>
                                        <FormDescription>Nota cancelada. Separe vários por vírgula; maiúsculas e espaços não importam</FormDescription>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="valorNaoCancelado"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Valor para Não Cancelado</FormLabel>
                                        <FormControl>
                                            <Input placeholder="Ex: N, Não" {...field} />
                                        </FormControl>
                                        <FormDescription>Nota válida. Qualquer outro valor gera um aviso</FormDescription>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <FormField
                            control={form.control}
                            name="ativa"
                            render={({ field }) => (
                                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4">
                                    <div className="space-y-0.5">
                                        <FormLabel className="text-base">Configuração Ativa</FormLabel>
                                        <FormDescription>
                                            Ativar esta configuração imediatamente após criação
                                        </FormDescription>
                                    </div>
                                    <FormControl>
                                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                                    </FormControl>
                                </FormItem>
                            )}
                        />

                        <div className={mode === "edit" ? "flex gap-4 justify-between" : "flex gap-4"}>
                            <div className={mode === "edit" ? "flex gap-2" : "flex gap-4"}>
                                <Button type="submit" disabled={submitting}>
                                    {submitting ? "Salvando..." : mode === "edit" ? "Salvar Alterações" : "Criar Configuração"}
                                </Button>
                                <Button type="button" variant="outline" onClick={onCancel}>
                                    Cancelar
                                </Button>
                            </div>
                            {mode === "edit" && onDelete ? (
                                <Button type="button" variant="destructive" onClick={onDelete}>
                                    <Trash2 className="mr-2 h-4 w-4" />Excluir
                                </Button>
                            ) : null}
                        </div>
                    </form>
                </Form>
            </CardContent>
        </Card>
    );
};

export default CancelamentoForm;
