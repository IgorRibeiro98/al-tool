/** A tecla pode ser atalho da página: ninguém a usou ainda, e o foco não está num campo, menu ou diálogo. */
export function livreParaAtalho(e: KeyboardEvent): boolean {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return false;
    const ocupado = "input, textarea, select, [contenteditable=true], [role=menu], [role=dialog], [role=alertdialog]";
    return !(e.target as Element).closest?.(ocupado);
}
