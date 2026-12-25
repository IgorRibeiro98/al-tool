import { expect, it } from "vitest";
import { detalheDaBase, emOrdemDeEnvio } from "./basesDaNova";
import { escolhaInicial, seguirAsBases, sugestaoDeNome, tocadasAoAbrir, vigente, type Regras } from "./escolhaInicial";
import { ficouDeFora } from "./ficouDeFora";

const base = (id: number, tipo: BaseType, periodo: string | null, campos: Partial<Base> = {}): Base => {
    const [mes, ano] = periodo?.split("/") ?? [];
    return {
        id,
        tipo,
        nome: tipo === "CONTABIL" ? "Razão" : "Livro",
        periodo,
        periodoChave: ano ? `${ano}-${mes}` : null,
        tabela_sqlite: `base_${id}`,
        rowCount: 10,
        ...campos,
    };
};
const BASES = [base(1, "CONTABIL", "10/2025"), base(2, "CONTABIL", "11/2025"), base(4, "FISCAL", "10/2025"), base(5, "FISCAL", "11/2025")];

// O SQLite não tem booleano: `ativa` chega como 0 ou 1.
const regra = (id: number, nome: string, ativa: unknown = 1) => ({ id, nome, ativa }) as never;
const regras = (campos: Partial<Regras> = {}): Regras => ({
    conciliacao: [regra(10, "Razão x Livro")],
    estorno: [regra(20, "Estorno por documento")],
    cancelamento: [regra(30, "Notas canceladas")],
    mapeamento: [regra(40, "Entradas")],
    ...campos,
});
const job = (campos: Partial<JobConciliacao> = {}): JobConciliacao => ({
    id: 3,
    nome: "Fechamento de outubro",
    status: "DONE",
    etapas: ["estorno", "conciliacao"],
    config_conciliacao_id: 10,
    config_estorno_id: 20,
    config_cancelamento_id: null,
    config_mapeamento_id: 40,
    bases: { a: [de(1)], b: [de(4)] },
    ...campos,
});
function de(id: number): BaseDoJob {
    const b = BASES.find((x) => x.id === id)!;
    return { id, nome: b.nome!, periodo: b.periodo, periodoChave: b.periodoChave };
}
const VARIAS = { estorno: [regra(21, "Por valor"), regra(20, "Estorno por documento")] };

const escolher = (endereco = "", p: Partial<Parameters<typeof escolhaInicial>[0]> = {}) =>
    escolhaInicial({ url: new URLSearchParams(endereco), bases: BASES, regras: regras(), ...p });

it("o endereço marca as bases, várias de um lado também", () => {
    expect(escolher("a=1&b=4")).toMatchObject({ a: [1], b: [4] });
    expect(escolher("a=1&a=2&b=4")).toMatchObject({ a: [1, 2], b: [4] });
    expect(escolher()).toMatchObject({ a: [], b: [], nome: "" });
});

it.each(["a=4&b=1", "a=99", "a=abc&b=", "a=1.5", "a=-1"])("endereço que não serve não marca nada: %s", (endereco) => {
    expect(escolher(endereco)).toMatchObject({ a: [], b: [] });
});

it("base que não foi lida não é marcada; a que está sendo lida, sim", () => {
    const bases = [base(1, "CONTABIL", null, { tabela_sqlite: null, ingest_status: "FAILED" }), base(4, "FISCAL", null, { tabela_sqlite: null, ingest_in_progress: true })];
    expect(escolher("a=1&b=4", { bases })).toMatchObject({ a: [], b: [4] });
});

it("com uma regra de cada tipo, todas as etapas vêm marcadas e escolhidas", () => {
    // Nem a última, que não usou cancelamento, muda isso.
    for (const ultima of [undefined, job()]) {
        const escolha = escolher("", { ultima });
        expect([...escolha.etapas].sort()).toEqual(["cancelamento", "conciliacao", "estorno"]);
        expect(escolha).toMatchObject({ conciliacao: 10, estorno: 20, cancelamento: 30, mapeamento: 40 });
    }
});

it("com várias, vale a da última conciliação", () => {
    const escolha = escolher("", { regras: regras(VARIAS), ultima: job() });
    expect(escolha.estorno).toBe(20);
    expect(escolha.etapas).toContain("estorno");
});

it("com várias e a última sem nenhuma do tipo, a etapa vem desmarcada", () => {
    const escolha = escolher("", { regras: regras(VARIAS), ultima: job({ etapas: ["conciliacao"], config_estorno_id: null }) });
    expect(escolha.estorno).toBeUndefined();
    expect(escolha.etapas).not.toContain("estorno");
});

it("se a última usou uma que não vale mais, a etapa continua marcada e a pessoa escolhe outra", () => {
    const escolha = escolher("", { regras: regras(VARIAS), ultima: job({ config_estorno_id: 99 }) });
    expect(escolha.estorno).toBeUndefined();
    expect(escolha.etapas).toContain("estorno");
});

it("sem nenhuma conciliação feita, só comparar as bases vem marcado entre os tipos com várias", () => {
    const varias = [regra(1, "x"), regra(2, "y")];
    const escolha = escolher("", { regras: { conciliacao: varias, estorno: varias, cancelamento: varias, mapeamento: varias } });
    expect(escolha.etapas).toEqual(["conciliacao"]);
    expect(escolha.conciliacao).toBeUndefined();
    expect(escolha.mapeamento).toBeUndefined();
});

it.each([0, false])("regra inativa (%s) não entra, e sem outra a etapa vem desmarcada", (inativa) => {
    expect(escolher("", { regras: regras({ estorno: [regra(20, "Velha", inativa)] }) }).etapas).not.toContain("estorno");
    const comOutra = escolher("", { regras: regras({ estorno: [regra(20, "Velha", inativa), regra(21, "Nova")] }), ultima: job() });
    expect(comOutra.estorno).toBe(21);
});

it("o mapeamento segue as mesmas regras", () => {
    const varios = { mapeamento: [regra(41, "Outro"), regra(40, "Entradas")] };
    expect(escolher("", { regras: regras(varios), ultima: job() }).mapeamento).toBe(40);
    expect(escolher("", { regras: regras(varios), ultima: job({ config_mapeamento_id: null }) }).mapeamento).toBeUndefined();
});

it("repetir uma conciliação traz bases, regras, etapas e nome", () => {
    const escolha = escolher("de=3", { de: job({ bases: { a: [de(1), de(2)], b: [de(4)] } }) });
    expect(escolha).toMatchObject({ nome: "Fechamento de outubro", a: [1, 2], b: [4], conciliacao: 10, estorno: 20, mapeamento: 40 });
    expect([...escolha.etapas].sort()).toEqual(["conciliacao", "estorno"]);
});

it("repetir uma sem mapeamento não acrescenta um", () => {
    expect(escolher("de=3", { de: job({ config_mapeamento_id: null }) }).mapeamento).toBeUndefined();
});

it("o nome que era o sugerido volta a seguir as bases", () => {
    expect(escolher("de=3", { de: job({ nome: "Razão 10/2025" }) }).nome).toBe("");
    // Só com a fiscal, a sugestão vinha dela.
    expect(escolher("de=3", { de: job({ nome: "Livro 10/2025", etapas: ["cancelamento"], bases: { a: [], b: [de(4)] } }) }).nome).toBe("");
});

it("as bases do endereço valem mais que as da repetida, até quando não sobrou nenhuma", () => {
    expect(escolher("de=3&a=2&b=", { de: job() })).toMatchObject({ a: [2], b: [], estorno: 20 });
});

const fora = (de?: JobConciliacao, p: Partial<Parameters<typeof ficouDeFora>[0]> = {}) =>
    ficouDeFora({ url: new URLSearchParams("de=3"), bases: BASES, regras: regras(), de, ...p }).map(
        ({ frase, nomes }) => `${[frase, nomes.join("; ")].filter(Boolean).join(": ")}.`,
    );

it("nada a dizer quando tudo ainda existe", () => {
    expect(fora(job())).toEqual([]);
});

it("base ou regra excluída desde então fica de fora, e isso é dito", () => {
    const antiga = job({
        bases: { a: [de(1), { id: 77, nome: "Razão antigo", periodo: "09/2025", periodoChave: "2025-09" }], b: [de(4)] },
        config_estorno_id: 99,
        config_mapeamento_id: 98,
    });
    const { a, estorno, etapas, mapeamento } = escolher("de=3", { de: antiga, regras: regras(VARIAS) });
    expect({ a, estorno, mapeamento }).toEqual({ a: [1], estorno: undefined, mapeamento: undefined });
    expect(etapas).toContain("estorno");
    expect(fora(antiga, { regras: regras(VARIAS) })).toEqual([
        "A base Razão antigo, 09/2025 não existe mais e ficou de fora.",
        "A regra de estorno foi excluída e ficou de fora.",
        "O mapeamento foi excluído e ficou de fora.",
    ]);
});

it("diz o nome da inativa, e o da que entrou no lugar por ser a única", () => {
    const inativa = regra(20, "Estorno por documento", 0);
    expect(fora(job(), { regras: regras({ estorno: [inativa] }) })).toEqual(["A regra Estorno por documento está inativa e ficou de fora."]);
    expect(fora(job(), { regras: regras({ estorno: [inativa, regra(21, "Por valor")] }) })).toEqual([
        "A regra Estorno por documento está inativa e ficou de fora. Entrou Por valor, a única ativa.",
    ]);
});

it("base que não pode mais ser usada fica de fora; lado que já veio vazio não é uma base excluída", () => {
    const bases = [base(1, "CONTABIL", "10/2025", { tabela_sqlite: null }), ...BASES.slice(1)];
    expect(fora(job(), { bases })).toEqual(["A base Razão, 10/2025 não foi lida e ficou de fora."]);
    expect(fora(job({ bases: { a: [], b: [de(4)] } }))).toEqual([]);
    // Já escolhidas de novo: o aviso não serve mais.
    expect(fora(job(), { bases, url: new URLSearchParams("de=3&a=2&b=4") })).toEqual([]);
});

it("a excluída não leva junto as que ainda existem", () => {
    const antiga = job({ bases: { a: [de(1)], b: [de(4)] }, basesExcluidas: { a: [77], b: [] } });
    expect(escolher("de=3", { de: antiga }).a).toEqual([1]);
    // De quem não rodou, a API só sabe o número da excluída.
    expect(fora(antiga)).toEqual(["Uma base contábil não existe mais e ficou de fora."]);
    expect(fora(job({ ...antiga, basesExcluidas: { a: [], b: [77, 78] } }))).toEqual(["2 bases fiscais não existem mais e ficaram de fora."]);
});

it("várias do mesmo lado cabem numa frase, com os nomes", () => {
    const sumiu = (id: number, periodo: string): BaseDoJob => ({ id, nome: "Razão antigo", periodo, periodoChave: null });
    const antiga = job({
        bases: { a: [de(1), sumiu(77, "08/2025"), sumiu(78, "09/2025")], b: [de(4), de(5)] },
        basesExcluidas: { a: [77, 78], b: [] },
    });
    const bases = BASES.map((b) => (b.tipo === "FISCAL" ? { ...b, tabela_sqlite: null } : b));
    expect(fora(antiga, { bases })).toEqual([
        "2 bases contábeis não existem mais e ficaram de fora: Razão antigo, 08/2025; Razão antigo, 09/2025.",
        "2 bases fiscais não foram lidas e ficaram de fora: Livro, 10/2025; Livro, 11/2025.",
    ]);
});

// ---------------------------------------------------------------- voltar para a tela

type Guardada = NonNullable<Parameters<typeof escolhaInicial>[0]["guardada"]>;
const guardada = (campos: Partial<Guardada> = {}): Guardada => ({
    nome: "Meu nome",
    decisoes: {
        conciliacao: { marcada: true, id: 11 },
        estorno: { marcada: false, id: 20 },
        cancelamento: { marcada: true, id: 30 },
        mapeamento: { marcada: true, id: null },
    },
    bases: { a: [de(1)], b: [de(4)] },
    ...campos,
});
const DUAS = { conciliacao: [regra(10, "Razão x Livro"), regra(11, "Razão x Saídas")] };

it("quem volta encontra o que tinha escolhido, e não o que a tela escolheria", () => {
    const escolha = escolher("a=1&b=4", { regras: regras(DUAS), ultima: job(), guardada: guardada() });
    expect(escolha).toMatchObject({ nome: "Meu nome", a: [1], b: [4], conciliacao: 11, estorno: 20, cancelamento: 30 });
    expect(escolha.mapeamento).toBeUndefined();
    expect([...escolha.etapas].sort()).toEqual(["cancelamento", "conciliacao"]);
    // Vale também sobre a conciliação que o endereço manda repetir, e o nome que seguia as bases continua seguindo.
    expect(escolher("de=3", { regras: regras(DUAS), de: job(), guardada: guardada({ nome: null }) })).toMatchObject({
        nome: "",
        conciliacao: 11,
        etapas: ["cancelamento", "conciliacao"],
    });
});

it("o tipo que não tinha regra não foi decidido: a criada agora vem escolhida, ou a da repetida volta", () => {
    const { conciliacao } = guardada().decisoes;
    const semEstorno = guardada({ decisoes: { conciliacao } });
    expect(escolher("", { regras: regras(DUAS), guardada: semEstorno })).toMatchObject({ conciliacao: 11, estorno: 20, mapeamento: 40 });
    expect(escolher("", { regras: regras(DUAS), guardada: semEstorno }).etapas).toContain("estorno");
    // Reativada no meio do caminho.
    expect(escolher("de=3", { regras: regras({ ...DUAS, ...VARIAS }), de: job(), guardada: semEstorno }).estorno).toBe(20);
});

it("o que deixou de valer enquanto a pessoa estava fora também é dito", () => {
    const p = {
        url: new URLSearchParams("a=1&a=77&b=4"),
        regras: regras({ conciliacao: [regra(10, "Razão x Livro")], cancelamento: [regra(30, "Notas canceladas", 0)] }),
        guardada: guardada({ bases: { a: [de(1), { id: 77, nome: "Razão antigo", periodo: "09/2025", periodoChave: "2025-09" }], b: [de(4)] } }),
    };
    expect(fora(undefined, p)).toEqual([
        "A base Razão antigo, 09/2025 não existe mais e ficou de fora.",
        "A regra de conciliação foi excluída e ficou de fora. Entrou Razão x Livro, a única ativa.",
        "A regra Notas canceladas está inativa e ficou de fora.",
    ]);
    expect(escolhaInicial({ bases: BASES, ...p })).toMatchObject({ a: [1], conciliacao: 10, etapas: ["conciliacao"] });
    // Endereço escrito à mão: nada foi escolhido antes, e não há o que dizer.
    expect(fora(undefined, { url: new URLSearchParams("a=77") })).toEqual([]);
});

it("a que ficou de fora sem estar na tela não é dita: ali estava a que servia", () => {
    const p = { regras: regras({ conciliacao: [regra(11, "Razão x Saídas")] }), url: new URLSearchParams("a=1&b=4") };
    const { decisoes } = guardada();
    const daUltima = { ...decisoes, conciliacao: { marcada: true, id: 10 }, mapeamento: { marcada: true, id: 40 } };
    const aviso = ["A regra de conciliação foi excluída e ficou de fora. Entrou Razão x Saídas, a única ativa."];
    expect(fora(undefined, { ...p, guardada: guardada({ decisoes: daUltima, tocadas: [], trocadas: ["conciliacao"] }) })).toEqual([]);
    // Era ela que estava na tela.
    expect(fora(undefined, { ...p, guardada: guardada({ decisoes: daUltima, tocadas: [], trocadas: [] }) })).toEqual(aviso);
    expect(fora(undefined, { ...p, guardada: guardada({ decisoes: daUltima, tocadas: ["conciliacao"] }) })).toEqual(aviso);
});

it("só está por vir a regra que a resposta pode trocar", () => {
    const servem = { conciliacao: [11] };
    expect(seguir({ servem }).porVir).toEqual(["conciliacao"]);
    expect(seguir({ servem, tocadas: ["conciliacao"] }).porVir).toEqual([]);
    expect(seguir({ servem, enviadas: { conciliacao: 10 } }).porVir).toEqual([]);
    expect(seguir({ servem, enviadas: { conciliacao: 99 } }).porVir).toEqual(["conciliacao"]);
});

it("se a repetida foi excluída no meio do caminho, valem as bases guardadas", () => {
    const some = { id: 77, nome: "Razão antigo", periodo: "09/2025", periodoChave: "2025-09" };
    const p = { guardada: guardada({ bases: { a: [de(1), some], b: [de(4)] } }) };
    expect(escolher("de=3", p)).toMatchObject({ a: [1], b: [4] });
    expect(fora(undefined, { ...p, regras: regras(DUAS) })).toEqual(["A base Razão antigo, 09/2025 não existe mais e ficou de fora."]);
    // Quem desmarcou tudo de um lado tem isso no endereço.
    expect(escolher("de=3&a=&b=4", p)).toMatchObject({ a: [], b: [4] });
});

// ---------------------------------------------------------------- a regra que serve para as bases

type De = Parameters<typeof seguirAsBases>[1];
const seguir = ({ servem, busca = "a=1&b=4", ...de }: Partial<Omit<De, "servem">> & { servem?: Partial<De["servem"]>; busca?: string }) => {
    const p = { regras: regras(DUAS), ultima: job(), ...de };
    const todas = servem && { conciliacao: [], estorno: [], cancelamento: [], ...servem };
    return seguirAsBases(escolher(busca, p), { ...p, tocadas: de.tocadas ?? [], servem: todas });
};

it("vem a regra que serve para as bases; a da última conciliação, se for uma delas", () => {
    expect(seguir({ servem: { conciliacao: [11] } })).toMatchObject({ escolha: { conciliacao: 11 }, porServir: ["conciliacao"] });
    expect(seguir({ servem: { conciliacao: [11, 10] } })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
    expect(seguir({ servem: { conciliacao: [] } })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
    expect(seguir({ servem: undefined })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] }); // a resposta ainda não veio
});

it("a que a pessoa escolheu não segue as bases", () => {
    expect(seguir({ servem: { conciliacao: [11] }, tocadas: ["conciliacao"] })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
});

it("a única ativa que sobra vale para quem não tinha escolhido, e não para quem escolheu a que saiu", () => {
    const de = { regras: regras({ conciliacao: [regra(10, "Razão x Livro", 0), regra(11, "Razão x Saídas")] }), ultima: job() };
    const antes = { ...escolher("a=1&b=4", { regras: regras(DUAS), ultima: job() }) };
    expect(seguirAsBases(antes, { ...de, tocadas: [] })).toMatchObject({ escolha: { conciliacao: 11 }, porServir: [] });
    expect(seguirAsBases(antes, { ...de, tocadas: ["conciliacao"] }).escolha.conciliacao).toBe(10);
});

it("a enviada fica, com a explicação se é a que serve; se saiu da lista, volta a seguir as bases", () => {
    const servem = { conciliacao: [11] };
    expect(seguir({ servem, enviadas: { conciliacao: 10 } })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
    expect(seguir({ servem, enviadas: { conciliacao: 11 } })).toMatchObject({ escolha: { conciliacao: 11 }, porServir: ["conciliacao"] });
    expect(seguir({ servem: undefined, enviadas: { conciliacao: 11 } })).toMatchObject({ escolha: { conciliacao: 11 }, porServir: [] });
    expect(seguir({ servem, enviadas: { conciliacao: 99 } }).escolha.conciliacao).toBe(11);
    expect(seguir({ servem, enviadas: { conciliacao: 11 }, tocadas: ["conciliacao"] }).escolha.conciliacao).toBe(10);
});

it("sem nenhuma conciliação feita, vem a usada mais recentemente das que servem", () => {
    expect(seguir({ ultima: undefined, servem: { conciliacao: [11, 10] } })).toMatchObject({ escolha: { conciliacao: 11 }, porServir: ["conciliacao"] });
});

it("a que serve mas saiu da lista, ou a única ativa, não é escolhida por servir", () => {
    const tres = { conciliacao: [...DUAS.conciliacao, regra(12, "Outra", 0)] };
    expect(seguir({ regras: regras(tres), servem: { conciliacao: [12, 99, 11] } }).escolha.conciliacao).toBe(11);
    expect(seguir({ regras: regras(), servem: { conciliacao: [10] }, ultima: undefined })).toMatchObject({ escolha: { conciliacao: 10 }, porServir: [] });
});

it("cada tipo só segue as bases com os lados dele marcados, e não mexe nas etapas nem no mapeamento", () => {
    const varias = regras({ ...DUAS, ...VARIAS, cancelamento: [regra(30, "Notas canceladas"), regra(31, "Outra")] });
    const servem = { conciliacao: [11], estorno: [21], cancelamento: [31] };
    const so = (busca: string) => seguir({ regras: varias, servem, busca });
    expect(so("a=1&b=")).toMatchObject({ escolha: { conciliacao: 10, estorno: 21 }, porServir: ["estorno"] });
    expect(so("a=&b=4")).toMatchObject({ escolha: { conciliacao: 10, estorno: 20, cancelamento: 31 }, porServir: ["cancelamento"] });
    expect(so("a=1&b=4").porServir).toHaveLength(3);
    expect(so("a=1&b=4").escolha).toMatchObject({ mapeamento: 40, etapas: ["estorno", "conciliacao"] });
});

it("ao abrir, já estão decididas as regras da repetida e as que a pessoa tinha escolhido", () => {
    expect(tocadasAoAbrir({})).toEqual([]);
    expect(tocadasAoAbrir({ de: job() })).toEqual(["estorno", "conciliacao"]);
    expect(tocadasAoAbrir({ de: job(), guardada: guardada({ tocadas: ["cancelamento"] }) })).toEqual(["cancelamento"]);
    // De antes de o app seguir as bases: não se sabe, e nada muda sozinho.
    expect(tocadasAoAbrir({ guardada: guardada() })).toHaveLength(3);
});

// ---------------------------------------------------------------- com a tela aberta

it("regra que sumiu da lista deixa de valer, e etapa sem regra nenhuma, também", () => {
    const escolha = { nome: "", etapas: ["estorno", "cancelamento", "conciliacao"] as EtapaConciliacao[], a: [1], b: [4], conciliacao: 10, estorno: 20, cancelamento: 30, mapeamento: 40 };
    expect(vigente(escolha, regras())).toEqual(escolha);
    const depois = vigente(escolha, regras({ estorno: [regra(20, "Velha", 0), regra(21, "Nova")], cancelamento: [], mapeamento: [] }));
    expect(depois).toMatchObject({ etapas: ["estorno", "conciliacao"], a: [1], b: [4], conciliacao: 10 });
    expect([depois.estorno, depois.cancelamento, depois.mapeamento]).toEqual([undefined, undefined, undefined]);
});

it("as bases vão da mais antiga para a mais nova, e o nome sugerido segue essa ordem", () => {
    const bases = [
        base(9, "CONTABIL", null),
        base(8, "CONTABIL", "safra 24"),
        base(7, "CONTABIL", "01/2026"),
        base(6, "CONTABIL", "12/2025", { nome: "Zeta" }),
        base(5, "CONTABIL", "12/2025", { nome: "Alfa" }),
        base(3, "CONTABIL", "12/2025", { nome: "Alfa" }),
    ];
    expect(emOrdemDeEnvio(bases).map((b) => b.id)).toEqual([3, 5, 6, 7, 8, 9]);
    expect(sugestaoDeNome(["estorno"], { a: [bases[3], bases[4]], b: [] })).toBe("Alfa + Zeta 12/2025");
});

it("a base relida sem sucesso diz que valem os dados de antes", () => {
    expect(detalheDaBase(base(1, "CONTABIL", "10/2025", { ingest_status: "FAILED" }))).toBe(
        "10/2025, 10 linhas. A última leitura falhou. Valem os dados de antes.",
    );
    expect(detalheDaBase(base(1, "CONTABIL", "10/2025", { ingest_status: "FAILED", tabela_sqlite: null }))).toBe("10/2025, 10 linhas");
});
