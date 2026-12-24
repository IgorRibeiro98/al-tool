import { beforeEach, expect, it } from "vitest";
import { avulsa, montada, type ChaveCadastrada, type ChaveDoLado, type Listas } from "./chavesCadastradas";
import { paresQueDividem, salvarChave, type ApiChaves, type RascunhoChave } from "./salvarChave";
import { SalvaEmParte } from "./useFormulario";

const lado = (id: number, base_tipo: string, columns: string[], base_subtipo: string | null = null): ChaveDoLado => ({ id, nome: "Nota", base_tipo, base_subtipo, columns });
const NOTA = montada({ id: 50, nome: "Nota", descricao: null, contabil_key_id: 1, fiscal_key_id: 2, contabil_key: lado(1, "CONTABIL", ["nota"]), fiscal_key: lado(2, "FISCAL", ["nf"]) });
const rascunho = (mudancas: Partial<RascunhoChave> = {}): RascunhoChave => ({
    nome: "Nota",
    descricao: null,
    a: { chaveId: 1, subtipo: null, colunas: ["nota"] },
    b: { chaveId: 2, subtipo: null, colunas: ["nf"] },
    ...mudancas,
});
const semIds = (r = rascunho()): RascunhoChave => ({ ...r, a: { ...r.a!, chaveId: null }, b: { ...r.b!, chaveId: null } });

const recusa = (status: number, error = "caiu") => Object.assign(new Error(error), { response: { status, data: { error } } });
const AGORA = "2999-01-01 00:00:00";

let erro: () => unknown;
let listas: Listas;
let pedidos: unknown[][];
let falha: (pedido: string) => boolean;
let api: ApiChaves;
beforeEach(() => {
    pedidos = [];
    falha = () => false;
    erro = () => recusa(500);
    listas = { pares: [], chaves: [] };
    let id = 100;
    const pedir =
        <T,>(nome: string, resposta: (...args: never[]) => T) =>
        async (...args: never[]) => {
            pedidos.push([nome, ...args]);
            if (falha(`${nome} ${args.map((a) => JSON.stringify(a)).join(" ")}`)) throw erro();
            return resposta(...args);
        };
    api = {
        criarLado: pedir("criarLado", (corpo: object) => ({ id: ++id, ...corpo }) as ChaveDoLado),
        mudarLado: pedir("mudarLado", (qual: number, corpo: object) => ({ ...lado(qual, qual === 1 ? "CONTABIL" : "FISCAL", []), ...corpo }) as ChaveDoLado),
        excluirLado: pedir("excluirLado", () => undefined),
        criarPar: pedir("criarPar", (corpo: object) => ({ id: 900, ...corpo }) as ChaveCadastrada),
        mudarPar: pedir("mudarPar", (qual: number, corpo: object) => ({ ...NOTA, id: qual, ...corpo }) as ChaveCadastrada),
        ler: pedir("ler", () => listas),
    } as ApiChaves;
});

it("criar manda a contábil, a fiscal e o par, nesta ordem", async () => {
    const salva = await salvarChave(null, semIds(), api);
    expect(pedidos).toEqual([
        ["criarLado", { nome: "Nota", descricao: null, base_tipo: "CONTABIL", base_subtipo: null, columns: ["nota"] }],
        ["criarLado", { nome: "Nota", descricao: null, base_tipo: "FISCAL", base_subtipo: null, columns: ["nf"] }],
        ["criarPar", { nome: "Nota", descricao: null, contabil_key_id: 101, fiscal_key_id: 102 }],
    ]);
    expect(salva).toMatchObject({ id: 900, contabil_key: { id: 101 }, fiscal_key: { id: 102 } });
});

it.each([
    ["criarPar", ["criarLado", "criarLado", "criarPar", "excluirLado", "excluirLado"]],
    ["FISCAL", ["criarLado", "criarLado", "excluirLado"]],
    ["CONTABIL", ["criarLado"]],
])("se %s falha ao criar, o que foi criado é apagado, e o erro é o que o app deu", async (qual, nomes) => {
    falha = (pedido) => pedido.includes(qual);
    await expect(salvarChave(null, semIds(), api)).rejects.toThrow("caiu");
    expect(pedidos.map(([nome]) => nome)).toEqual(nomes);
});

it("se nem apagar dá certo, diz o que sobrou", async () => {
    falha = (pedido) => /criarPar|excluirLado 101/.test(pedido);
    const dito = await salvarChave(null, semIds(), api).catch((e) => e);
    expect(dito).toBeInstanceOf(SalvaEmParte);
    expect(dito.message).toContain("O lado contábil ficou na lista");
    expect(dito.message).not.toContain("fiscal ficou");
    expect(dito.gravada).toBeUndefined();
});

it("editar manda só o que mudou", async () => {
    await salvarChave(50, rascunho(), api, NOTA);
    expect(pedidos).toEqual([]);
    await salvarChave(50, rascunho({ nome: "Nota nova" }), api, NOTA);
    expect(pedidos.splice(0)).toEqual([["mudarPar", 50, { nome: "Nota nova" }]]);
    await salvarChave(50, rascunho({ b: { chaveId: 2, subtipo: "Entradas", colunas: ["nf"] } }), api, NOTA);
    expect(pedidos.splice(0)).toEqual([["mudarLado", 2, { base_subtipo: "Entradas" }]]);
    await salvarChave(50, rascunho({ a: { chaveId: 1, subtipo: null, colunas: ["nota", "valor"] } }), api, NOTA);
    expect(pedidos).toEqual([["mudarLado", 1, { columns: ["nota", "valor"] }]]);
});

it("salva pela metade: diz o que foi e o que não foi, e devolve como ficou no banco", async () => {
    falha = (pedido) => pedido.startsWith("mudarLado 2");
    const r = rascunho({ nome: "Outra", a: { chaveId: 1, subtipo: null, colunas: ["nota", "valor"] }, b: { chaveId: 2, subtipo: null, colunas: ["nf", "vl"] } });
    const dito = await salvarChave(50, r, api, NOTA).catch((e) => e);
    expect(dito).toBeInstanceOf(SalvaEmParte);
    expect(dito.message).toBe("O lado contábil já foi salvo. Falta salvar o lado fiscal e o nome: caiu");
    expect(dito.gravada).toMatchObject({ id: 50, nome: "Nota", contabil_key: { columns: ["nota", "valor"] }, fiscal_key: { columns: ["nf"] } });
    // De novo, a partir do que ficou: só o que faltava.
    pedidos = [];
    falha = () => false;
    await salvarChave(50, r, api, dito.gravada);
    expect(pedidos).toEqual([
        ["mudarLado", 2, { columns: ["nf", "vl"] }],
        ["mudarPar", 50, { nome: "Outra" }],
    ]);
});

it("completar a avulsa cria o outro lado e o par, e não mexe na que existe", async () => {
    const solta = avulsa(lado(1, "CONTABIL", ["nota"]));
    await salvarChave(null, rascunho({ b: { chaveId: null, subtipo: null, colunas: ["nf"] } }), api, solta);
    expect(pedidos.map(([nome]) => nome)).toEqual(["criarLado", "criarPar"]);
    expect(pedidos[1][1]).toMatchObject({ contabil_key_id: 1, fiscal_key_id: 101 });
});

it("a avulsa muda sozinha, com o nome e a descrição dela, e continua avulsa", async () => {
    const salva = await salvarChave(null, rascunho({ nome: "Só esta", b: null }), api, avulsa(lado(1, "CONTABIL", ["nota"])));
    expect(pedidos).toEqual([["mudarLado", 1, { nome: "Só esta" }]]);
    expect(salva).toMatchObject({ id: -1, fiscal_key: null });
});

it("o par que perdeu um lado muda de nome sem ele, e completá-lo aponta o par para a chave nova", async () => {
    const semFiscal = montada({ ...NOTA, fiscal_key: null });
    await salvarChave(50, rascunho({ nome: "Outra", b: null }), api, semFiscal);
    expect(pedidos.splice(0)).toEqual([["mudarPar", 50, { nome: "Outra" }]]);
    await salvarChave(50, rascunho({ b: { chaveId: null, subtipo: null, colunas: ["nf"] } }), api, semFiscal);
    expect(pedidos[1]).toEqual(["mudarPar", 50, { fiscal_key_id: 101 }]);
});

it("a chave que está no lado errado fica como está, até alguém mudar o lado: aí nasce outra, do tipo certo", async () => {
    const trocada = montada({ ...NOTA, contabil_key: lado(1, "FISCAL", ["nota"]) });
    const errado = { chaveId: null, subtipo: null, colunas: ["nota"] };
    await salvarChave(50, rascunho({ nome: "Outra", a: errado }), api, trocada);
    expect(pedidos.splice(0)).toEqual([["mudarPar", 50, { nome: "Outra" }]]);
    await salvarChave(50, rascunho({ a: { ...errado, colunas: ["valor"] } }), api, trocada);
    expect(pedidos).toEqual([
        ["criarLado", expect.objectContaining({ base_tipo: "CONTABIL", columns: ["valor"] })],
        ["mudarPar", 50, { contabil_key_id: 101 }],
    ]);
});

it("paresQueDividem: quem mais usa uma das chaves de lado, ou só a do lado que interessa", () => {
    const par = (id: number, nome: string, contabil_key_id: number, fiscal_key_id: number) => ({ id, nome, contabil_key_id, fiscal_key_id });
    const nota = par(50, "Nota", 1, 2);
    const pares = [nota, par(51, "Nota e valor", 1, 3), par(52, "Só fiscal", 4, 2), par(53, "Outra", 5, 6), par(54, "Sem lados", null as never, null as never)];
    const nomes = (...args: Parameters<typeof paresQueDividem>) => paresQueDividem(...args).map((p) => p.nome);
    expect(nomes(nota, pares)).toEqual(["Nota e valor", "Só fiscal"]);
    expect(nomes(nota, pares, ["b"])).toEqual(["Só fiscal"]);
    expect(nomes(nota, pares, [])).toEqual([]);
    expect(nomes(pares[4], pares)).toEqual([]);
});

// ---------------------------------------------------------------- a resposta que se perde

const semResposta = () => new Error("Network Error");
const nomes = () => pedidos.map(([nome]) => nome);
const PAR_CRIADO = { id: 900, nome: "Nota", descricao: null, contabil_key_id: 101, fiscal_key_id: 102 };
const criada = (id: number, base_tipo: string, columns: string[], created_at = AGORA) => ({ ...lado(id, base_tipo, columns), created_at });

it("o par foi criado e a resposta se perdeu: ele é reconhecido, e nada é apagado", async () => {
    erro = semResposta;
    falha = (pedido) => pedido.startsWith("criarPar");
    listas = { pares: [PAR_CRIADO], chaves: [] };
    await expect(salvarChave(null, semIds(), api)).resolves.toMatchObject({ id: 900, contabil_key: { id: 101 } });
    expect(nomes()).toEqual(["criarLado", "criarLado", "criarPar", "ler"]);
});

it("o par foi criado e o app respondeu com erro: a recusa de apagar o lado é que conta, e ele é reconhecido", async () => {
    falha = (pedido) => pedido.startsWith("criarPar");
    listas = { pares: [PAR_CRIADO], chaves: [] };
    api.excluirLado = async () => {
        throw recusa(409, "em uso");
    };
    await expect(salvarChave(null, semIds(), api)).resolves.toMatchObject({ id: 900 });
});

it("sem poder ler nem apagar, diz que ela pode ter sido criada, e não que sobraram lados", async () => {
    erro = semResposta;
    falha = (pedido) => /criarPar|ler|excluirLado/.test(pedido);
    const dito = await salvarChave(null, semIds(), api).catch((e) => e);
    expect(dito).toBeInstanceOf(SalvaEmParte);
    expect(dito.message).toContain("A chave pode ter sido criada mesmo assim. Confira na lista antes de tentar de novo.");
    expect(dito.message).not.toContain("ficou na lista");
});

it("o primeiro lado foi criado e a resposta se perdeu: segue com ele", async () => {
    erro = semResposta;
    falha = (pedido) => pedido.includes("CONTABIL");
    listas = { pares: [], chaves: [criada(77, "CONTABIL", ["nota"]), criada(76, "CONTABIL", ["valor"]), criada(5, "CONTABIL", ["nota"], "2025-01-01 00:00:00")] };
    await salvarChave(null, semIds(), api);
    expect(pedidos.at(-1)).toEqual(["criarPar", { nome: "Nota", descricao: null, contabil_key_id: 77, fiscal_key_id: 101 }]);
});

it.each([
    ["a lista ainda não o mostra", [criada(5, "CONTABIL", ["nota"], "2025-01-01 00:00:00")]],
    ["há dois iguais, e não dá para saber qual é", [criada(77, "CONTABIL", ["nota"]), criada(78, "CONTABIL", ["nota"])]],
])("o primeiro lado fica sem resposta e %s: diz que pode ter sido criado", async (_, chaves) => {
    erro = semResposta;
    falha = (pedido) => pedido.includes("CONTABIL");
    listas = { pares: [], chaves };
    const dito = await salvarChave(null, semIds(), api).catch((e) => e);
    expect(nomes()).toEqual(["criarLado", "ler"]);
    expect(dito.message).toContain("O lado contábil pode ter sido criado mesmo assim. Confira na lista");
});

it("o lado só reconhecido na lista não é apagado ao desfazer: pode ser de outra janela", async () => {
    erro = semResposta;
    falha = (pedido) => pedido.includes("CONTABIL");
    listas = { pares: [], chaves: [criada(77, "CONTABIL", ["nota"])] };
    api.criarPar = async () => {
        throw recusa(500);
    };
    const dito = await salvarChave(null, semIds(), api).catch((e) => e);
    expect(pedidos.filter(([nome]) => nome === "excluirLado")).toEqual([["excluirLado", 101]]);
    expect(dito.message).toContain("O lado contábil pode ter ficado na lista como uma chave sem o outro lado.");
});

it("a mudança de um lado que ficou sem resposta, mas foi gravada, não é uma falha", async () => {
    erro = semResposta;
    falha = (pedido) => pedido.startsWith("mudarLado");
    listas = { pares: [], chaves: [lado(2, "FISCAL", ["nf", "vl"])] };
    const salva = await salvarChave(50, rascunho({ b: { chaveId: 2, subtipo: null, colunas: ["nf", "vl"] } }), api, NOTA);
    expect(salva.fiscal_key!.columns).toEqual(["nf", "vl"]);
});

it("o lado que outra janela excluiu é dito em português, e a chave não passa por excluída", async () => {
    erro = () => recusa(404, "Not found");
    falha = (pedido) => pedido.startsWith("mudarLado 2");
    const r = rascunho({ a: { chaveId: 1, subtipo: null, colunas: ["nota", "valor"] }, b: { chaveId: 2, subtipo: null, colunas: ["nf", "vl"] } });
    const dito = await salvarChave(50, r, api, NOTA).catch((e) => e);
    expect(dito.message).toBe("O lado contábil já foi salvo. Falta salvar o lado fiscal, porque o lado fiscal foi excluído em outra janela.");
    const so = await salvarChave(50, { ...r, a: rascunho().a }, api, NOTA).catch((e) => e);
    expect(so).toBeInstanceOf(SalvaEmParte);
    expect(so.message).toBe("Não foi possível salvar, porque o lado fiscal foi excluído em outra janela.");
});

// ---------------------------------------------------------------- mudar só esta

const SO_ESTA = rascunho({ a: { chaveId: null, subtipo: null, colunas: ["valor"] } });

it("mudar só esta cria o lado novo, aponta o par para ele e não toca no antigo", async () => {
    await salvarChave(50, SO_ESTA, api, NOTA);
    expect(pedidos).toEqual([
        ["criarLado", { nome: "Nota", descricao: null, base_tipo: "CONTABIL", base_subtipo: null, columns: ["valor"] }],
        ["mudarPar", 50, { contabil_key_id: 101 }],
    ]);
});

it("mudar só esta: se o par não muda, o lado novo é apagado; se mudou sem resposta, é reconhecido", async () => {
    falha = (pedido) => pedido.startsWith("mudarPar");
    await expect(salvarChave(50, SO_ESTA, api, NOTA)).rejects.toThrow("caiu");
    expect(pedidos.at(-1)).toEqual(["excluirLado", 101]);
    erro = semResposta;
    listas = { pares: [{ ...NOTA, contabil_key_id: 102 }], chaves: [] };
    await expect(salvarChave(50, SO_ESTA, api, NOTA)).resolves.toMatchObject({ id: 50, contabil_key: { id: 102, columns: ["valor"] } });
});

it("com os dois lados só reconhecidos e o par sem resposta, nada é apagado, e diz que a chave pode ter sido criada", async () => {
    erro = semResposta;
    falha = (pedido) => !pedido.startsWith("ler");
    listas = { pares: [], chaves: [criada(77, "CONTABIL", ["nota"]), criada(78, "FISCAL", ["nf"])] };
    const dito = await salvarChave(null, semIds(), api).catch((e) => e);
    expect(pedidos.map(([nome]) => nome).filter((nome) => nome !== "ler")).toEqual(["criarLado", "criarLado", "criarPar"]);
    expect(dito.message).toContain("A chave pode ter sido criada mesmo assim. Confira na lista");
});
