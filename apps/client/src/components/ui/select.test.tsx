import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "./select";

const NOMES = ["Data", "Documento", "Nota Fiscal", "Fornecedor", "Histórico", "Estorno", "Valor", "Conta"];

async function abrir(nomes: string[], escolhida?: string) {
    const usuario = userEvent.setup();
    const aoMudar = vi.fn();
    render(
        <Select defaultValue={escolhida} onValueChange={aoMudar}>
            <SelectTrigger aria-label="Coluna">
                <SelectValue placeholder="Escolha" />
            </SelectTrigger>
            <SelectContent>
                {nomes.map((nome) => (
                    <SelectItem key={nome} value={nome}>
                        {nome}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>,
    );
    await usuario.click(screen.getByRole("combobox", { name: "Coluna" }));
    await screen.findByRole("listbox");
    return { usuario, aoMudar };
}
const opcoes = () => screen.queryAllByRole("option").map((o) => o.textContent);
const busca = () => screen.getByPlaceholderText("Pesquisar...");

it.each([
    ["sem nada escolhido", undefined],
    ["com uma escolhida que a busca não acha", "Data"],
    ["com uma escolhida que a busca acha", "Nota Fiscal"],
])("quem digita na busca continua nela, %s", async (_, escolhida) => {
    const { usuario, aoMudar } = await abrir(NOMES, escolhida);
    await usuario.click(busca());
    await usuario.keyboard("nota");
    expect(busca()).toHaveFocus();
    expect(busca()).toHaveValue("nota");
    expect(opcoes()).toEqual(["Nota Fiscal"]);

    // Apagar traz as outras de volta, inclusive a escolhida, e o foco fica.
    await usuario.keyboard("{Backspace}{Backspace}{Backspace}{Backspace}do");
    expect(busca()).toHaveFocus();
    expect(opcoes()).toEqual(["Documento", "Fornecedor"]);

    await usuario.click(screen.getByRole("option", { name: "Documento" }));
    expect(aoMudar.mock.calls).toEqual([["Documento"]]);
});

it.each([
    [7, false],
    [8, true],
])("com %i opções, a busca aparece: %s", async (quantas, aparece) => {
    await abrir(NOMES.slice(0, quantas));
    expect(opcoes()).toHaveLength(quantas);
    expect(screen.queryByPlaceholderText("Pesquisar...") !== null).toBe(aparece);
});

it("com grupos, conta as opções de todos e esconde o grupo em que nada serve", async () => {
    const usuario = userEvent.setup();
    render(
        <Select defaultValue="Valor">
            <SelectTrigger aria-label="Coluna">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {[NOMES.slice(0, 4), NOMES.slice(4)].map((nomes, i) => (
                    <SelectGroup key={i}>
                        <SelectLabel>{`Grupo ${i}`}</SelectLabel>
                        {nomes.map((nome) => (
                            <SelectItem key={nome} value={nome}>
                                {nome}
                            </SelectItem>
                        ))}
                    </SelectGroup>
                ))}
            </SelectContent>
        </Select>,
    );
    await usuario.click(screen.getByRole("combobox"));
    const lista = await screen.findByRole("listbox");
    await waitFor(() => expect(within(lista).getAllByRole("group")).toHaveLength(2));
    await usuario.click(busca());
    await usuario.keyboard("est");
    expect(busca()).toHaveFocus();
    expect(within(lista).getAllByRole("group")).toHaveLength(1);
    expect(opcoes()).toEqual(["Estorno"]);
});
