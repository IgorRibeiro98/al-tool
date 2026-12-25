import { expect, it } from "vitest";
import { letraDaColuna, numeroDaColuna } from "./colunaDaPlanilha";

it.each([[1, "A"], [3, "C"], [26, "Z"], [27, "AA"], [73, "BU"], [16384, "XFD"]])("%i é %s, nos dois sentidos", (numero, letra) => {
    expect(letraDaColuna(numero)).toBe(letra);
    expect(numeroDaColuna(letra)).toBe(numero);
    expect(numeroDaColuna(` ${letra.toLowerCase()} `)).toBe(numero);
});

it.each(["", "1", "A1", "Ç", "A B", "XFE", "AAAA"])("%j não é coluna de planilha", (texto) => {
    expect(numeroDaColuna(texto)).toBeNull();
});
