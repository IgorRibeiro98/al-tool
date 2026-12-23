import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { marcarMouse } from "./mouse";

it("o <html> diz se a última ação foi do mouse, e o teclado desfaz", async () => {
    const usuario = userEvent.setup();
    const desligar = marcarMouse();
    const comMouse = () => document.documentElement.hasAttribute("data-mouse");
    expect(comMouse()).toBe(false);

    await usuario.hover(document.body);
    expect(comMouse()).toBe(true);
    await usuario.keyboard("{ArrowDown}");
    expect(comMouse()).toBe(false);
    await usuario.pointer({ keys: "[MouseLeft]", target: document.body });
    expect(comMouse()).toBe(true);

    desligar();
    expect(comMouse()).toBe(false);
    await usuario.hover(document.body);
    expect(comMouse()).toBe(false);
});
