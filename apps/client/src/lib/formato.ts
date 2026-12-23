const INTEIRO = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

// "exceptZero" decide o sinal depois de arredondar: um resto de soma como -0,0000001 sai "0,00", e não "-0,00".
const COM_SINAL = new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
});

/** 1034 → "1.034" */
export function inteiro(n: number): string {
    return INTEIRO.format(n);
}

/** 184.7 → "+184,70"; -3 → "−3,00", com o sinal de menos, que tem a largura do "+"; 0 → "0,00" */
export function diferenca(n: number): string {
    return COM_SINAL.format(n).replace("-", "\u2212");
}

/** 1234.5 → "1.234,50"; -3 → "−3,00"; sem valor → "" */
export function valor(n: number | null | undefined): string {
    return n == null ? "" : diferenca(n).replace("+", "");
}

const SO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const SEM_FUSO = /^\d{4}-\d{2}-\d{2}[ T][\d:.]+$/;

/** "23/12/2026", no fuso do computador; vazio ou ilegível → "". O SQLite grava em UTC, sem dizer o fuso. */
export function data(iso?: string | null): string {
    if (!iso) return "";
    if (SO_DATA.test(iso)) return iso.split("-").reverse().join("/");
    const d = new Date(SEM_FUSO.test(iso) ? `${iso.replace(" ", "T")}Z` : iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR");
}
