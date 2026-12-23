import type { FC, ReactNode } from 'react';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel,
} from '@/components/ui/alert-dialog';

type ConfirmDeleteDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Chamado ao confirmar; o dialog aguarda a promise antes de fechar. */
    onConfirm: () => void | Promise<void>;
    /** Desabilita os botões e mostra "Excluindo..." enquanto true. */
    deleting?: boolean;
    title?: string;
    description?: ReactNode;
    confirmLabel?: string;
};

/**
 * Dialog padrão de confirmação de exclusão usado em todas as listas.
 * Mantém o botão desabilitado durante o await e não fecha antes de concluir.
 */
export const ConfirmDeleteDialog: FC<ConfirmDeleteDialogProps> = ({
    open,
    onOpenChange,
    onConfirm,
    deleting = false,
    title = 'Confirmação de Exclusão',
    description = 'Deseja realmente deletar este item? Esta ação não pode ser desfeita.',
    confirmLabel = 'Excluir',
}) => (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
            <AlertDialogHeader>
                <AlertDialogTitle>{title}</AlertDialogTitle>
                <AlertDialogDescription>{description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting} onClick={() => onOpenChange(false)}>
                    Cancelar
                </AlertDialogCancel>
                <AlertDialogAction
                    disabled={deleting}
                    onClick={(e) => {
                        e.preventDefault();
                        void onConfirm();
                    }}
                >
                    {deleting ? 'Excluindo...' : confirmLabel}
                </AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
    </AlertDialog>
);

export default ConfirmDeleteDialog;
