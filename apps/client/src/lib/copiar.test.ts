import { afterEach, expect, it, vi } from "vitest";
import { copiarSemMenosTipografico } from "./copiar";

afterEach(() => vi.restoreAllMocks());

/** Copia `texto` e diz o que foi para a área de transferência; nulo é o comportamento do navegador. */
function copiar(texto: string) {
    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => texto } as Selection);
    const setData = vi.fn();
    const preventDefault = vi.fn();
    copiarSemMenosTipografico({ clipboardData: { setData }, preventDefault } as never);
    expect(preventDefault).toHaveBeenCalledTimes(setData.mock.calls.length);
    return setData.mock.calls[0] ?? null;
}

it("o sinal de menos da tela vira o hífen que o Excel lê como número", () => {
    expect(copiar("Nota 1\n\u22121.234,50\n\u22120,01")).toEqual(["text/plain", "Nota 1\n-1.234,50\n-0,01"]);
});

it("sem sinal de menos, a cópia é a do navegador", () => {
    expect(copiar("1.234,50")).toBeNull();
    expect(copiar("")).toBeNull();
});
