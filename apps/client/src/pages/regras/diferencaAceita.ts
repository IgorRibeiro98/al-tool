/** Como se escreve aqui: "1.234,56", "0,5", ",5" e "1.234", que é mil duzentos e trinta e quatro. */
const DAQUI = /^(?=.*\d)(?:[1-9]\d{0,2}(?:\.\d{3})+|\d*)(?:,\d*)?$/;
/** Colado de outro lugar: "2.50" e "1,234.56". */
const DE_FORA = /^(?:[1-9]\d{0,2}(?:,\d{3})+|\d*)\.\d{1,2}$/;
const CASAS_DEMAIS = /^\d*[.,]\d{3,}$/;

const MOSTRAR = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 20 });

/** 2.5 → "2,50". Não arredonda: um limite de meio centavo, gravado por outra versão, aparece como é. */
export const mostrarReais = (valor: number) => MOSTRAR.format(valor);

/** Vazio vale zero, como no backend. */
export function lerReais(texto: string): { valor?: number; erro?: string } {
    if (!texto.trim()) return { valor: 0 };
    const s = texto.replace(/^\s*R\$|\s/gi, "");
    if (/^[-\u2212]/.test(s)) return { erro: "A diferença aceita não pode ser negativa." };
    const daqui = DAQUI.test(s);
    if ((daqui && /,\d{3,}$/.test(s)) || (!daqui && CASAS_DEMAIS.test(s))) return { erro: "Use até duas casas depois da vírgula." };
    const valor = daqui ? Number(s.replace(/\./g, "").replace(",", ".")) : DE_FORA.test(s) ? Number(s.replace(/,/g, "")) : NaN;
    // Além disso, os centavos já se perdem na conta.
    if (!Number.isSafeInteger(Math.round(valor * 100))) return { erro: "Digite um valor em reais, como 1,00." };
    return { valor };
}
