/** Só para o leitor de tela. Um painel aberto esconde dele o resto da página, menos o que tem `aria-live`. */
export function Anuncio({ vez, texto }: { vez: number; texto: string }) {
    return (
        <p role="status" aria-live="polite" className="sr-only">
            {/* A `key` troca o elemento: duas frases iguais seguidas também são uma mudança, e as duas são lidas. */}
            <span key={vez}>{texto}</span>
        </p>
    );
}
