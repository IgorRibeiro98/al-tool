/** Algo em curso, sem percentual: o motor não sabe quanto falta. O que está acontecendo vai em texto, embaixo. */
export function BarraEmCurso() {
    return (
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-[3px] bg-secondary">
            <div className="h-full w-[35%] animate-vaivem bg-primary motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-50" />
        </div>
    );
}
