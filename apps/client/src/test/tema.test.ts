import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../index.css"), "utf8");

type Tema = "claro" | "escuro";

const ORIGINAIS = { // cores aprovadas: não podem mudar
    claro: {
        background: "0 0% 98%",
        foreground: "222 47% 11%",
        card: "0 0% 100%",
        "card-foreground": "222 47% 11%",
        popover: "0 0% 100%",
        "popover-foreground": "222 47% 11%",
        primary: "162 100% 40%",
        "primary-foreground": "222 47% 11%",
        secondary: "214 32% 91%",
        "secondary-foreground": "222 47% 11%",
        muted: "210 40% 96%",
        "muted-foreground": "215 16% 47%",
        accent: "210 40% 96%",
        "accent-foreground": "222 47% 11%",
        destructive: "0 84% 60%",
        "destructive-foreground": "0 0% 100%",
        success: "142 76% 36%",
        "success-foreground": "222 47% 11%",
        warning: "38 92% 50%",
        "warning-foreground": "222 47% 11%",
        info: "199 89% 48%",
        "info-foreground": "222 47% 11%",
        border: "214 32% 91%",
        input: "214 32% 91%",
        ring: "162 100% 40%",
        "sidebar-background": "0 0% 100%",
        "sidebar-foreground": "222 47% 11%",
        "sidebar-primary": "162 100% 40%",
        "sidebar-primary-foreground": "222 47% 11%",
        "sidebar-accent": "210 40% 96%",
        "sidebar-accent-foreground": "222 47% 11%",
        "sidebar-border": "214 32% 91%",
        "sidebar-ring": "162 100% 40%",
    },
    escuro: {
        background: "220 18% 10%",
        foreground: "210 20% 96%",
        card: "220 16% 14%",
        "card-foreground": "210 20% 96%",
        popover: "220 16% 14%",
        "popover-foreground": "210 20% 96%",
        primary: "162 100% 40%",
        "primary-foreground": "222 47% 11%",
        secondary: "217 20% 24%",
        "secondary-foreground": "210 20% 96%",
        muted: "220 12% 22%",
        "muted-foreground": "220 10% 70%",
        accent: "220 16% 24%",
        "accent-foreground": "210 20% 96%",
        destructive: "0 63% 31%",
        "destructive-foreground": "210 40% 98%",
        success: "142 70% 45%",
        "success-foreground": "222 47% 11%",
        warning: "38 92% 50%",
        "warning-foreground": "222 47% 11%",
        info: "199 89% 48%",
        "info-foreground": "222 47% 11%",
        border: "220 12% 26%",
        input: "220 12% 26%",
        ring: "162 100% 40%",
        "sidebar-background": "220 20% 9%",
        "sidebar-foreground": "210 20% 96%",
        "sidebar-primary": "162 100% 40%",
        "sidebar-primary-foreground": "222 47% 11%",
        "sidebar-accent": "220 14% 18%",
        "sidebar-accent-foreground": "210 20% 96%",
        "sidebar-border": "220 12% 26%",
        "sidebar-ring": "162 100% 40%",
    },
};
const NOVAS = {
    claro: { linha: "222 47% 11% / 0.48", "marca-aviso": "38 92% 38%", "marca-erro": "0 84% 60%" },
    escuro: { linha: "210 20% 96% / 0.38", "marca-aviso": "38 92% 50%", "marca-erro": "0 84% 60%" },
};

/** Variáveis CSS do bloco `:root` (tema claro) ou `.dark` (tema escuro). */
function variaveis(css: string, tema: Tema): Record<string, string> {
    const seletor = tema === "claro" ? ":root" : "\\.dark";
    const bloco = css.match(new RegExp(`${seletor}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    return Object.fromEntries(
        [...bloco.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, nome, valor]) => [nome, valor.trim()]),
    );
}

/** Converte "H S% L% / A" em canais sRGB de 0 a 1 mais a opacidade. */
function rgba(valor: string) {
    const [h, s, l, a = 1] = valor.match(/[\d.]+/g)!.map(Number);
    const amplitude = (s / 100) * Math.min(l / 100, 1 - l / 100);
    const canal = (n: number) => {
        const k = (n + h / 30) % 12;
        return l / 100 - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return { rgb: [canal(0), canal(8), canal(4)], a };
}

function luminancia(rgb: number[]) {
    const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contraste WCAG da cor `nome` sobre `fundo`, compondo a transparência. */
function contraste(vars: Record<string, string>, nome: string, fundo: string): number {
    const frente = rgba(vars[nome]);
    const base = rgba(vars[fundo]).rgb;
    const composta = frente.rgb.map((c, i) => c * frente.a + base[i] * (1 - frente.a));
    const [escura, clara] = [luminancia(composta), luminancia(base)].sort((x, y) => x - y);
    return (clara + 0.05) / (escura + 0.05);
}

it.each(["claro", "escuro"] as const)("as cores do tema %s não mudaram", (t) => {
    const { radius, ...cores } = variaveis(css, t);
    expect(cores).toEqual({ ...ORIGINAIS[t], ...NOVAS[t] });
});

it.each(["claro", "escuro"] as const)("marcas e contornos têm contraste 3:1 no tema %s", (t) => {
    for (const nome of ["linha", "marca-aviso", "marca-erro", "success"]) {
        expect(contraste(variaveis(css, t), nome, "background"), nome).toBeGreaterThanOrEqual(3);
    }
});
