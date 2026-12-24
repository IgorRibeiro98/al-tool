/** XFD, a última coluna de uma planilha do Excel. */
const ULTIMA = 16_384;

/** 1 → "A", 28 → "AB", como no Excel. */
export function letraDaColuna(n: number): string {
    return n < 1 ? "" : letraDaColuna(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26));
}

/** "a" → 1, "AB" → 28; nulo se não é coluna de planilha. */
export function numeroDaColuna(texto: string): number | null {
    const letras = texto.trim().toUpperCase();
    if (!/^[A-Z]{1,3}$/.test(letras)) return null;
    const numero = [...letras].reduce((soma, letra) => soma * 26 + letra.charCodeAt(0) - 64, 0);
    return numero <= ULTIMA ? numero : null;
}
