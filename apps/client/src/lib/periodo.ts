/** "2025-12" → "12/2025" */
export function rotuloPeriodo(chave: string): string {
    const [ano, mes] = chave.split("-");
    return `${mes}/${ano}`;
}

// A regra de backend/src/altool/domain/periodo.py. Ano com dois dígitos não é adivinhado.
const MES_ANO = /^([0-9]{1,2})[/-]((?:19|20)[0-9]{2})$/;
const ANO_MES = /^((?:19|20)[0-9]{2})[/-]([0-9]{1,2})$/;

/** "12/2025", "12-2025" e "2025-12" → "2025-12". O que não for mês e ano → nulo. */
export function chaveDoPeriodo(texto: string): string | null {
    const limpo = texto.trim();
    const [, mes, ano] = MES_ANO.exec(limpo) ?? [];
    const [, anoAntes, mesDepois] = ANO_MES.exec(limpo) ?? [];
    const numero = Number(mes ?? mesDepois);
    return numero >= 1 && numero <= 12 ? `${ano ?? anoAntes}-${String(numero).padStart(2, "0")}` : null;
}

const COMPLETOS = ["01/2025", "1/2025", "2025-01", "01/1999", "1/1999", "1999-01"];

/** O começo de um mês e ano, para não reclamar de quem ainda está digitando. */
export const podeVirarPeriodo = (texto: string) => COMPLETOS.some((modelo) => chaveDoPeriodo(texto + modelo.slice(texto.length)));

/** "a, b e c" */
export const emLista = (itens: string[]) =>
    itens.length < 2 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`;

const mesesDesdeOZero = (chave: string) => Number(chave.slice(0, 4)) * 12 + Number(chave.slice(5));

/** "10 e 11/2025" */
const doMesmoAno = (chaves: string[]) => `${emLista(chaves.map((c) => c.slice(5)))}/${chaves[0].slice(0, 4)}`;

/** "10 e 11/2025"; "12/2025 e 01/2026"; com mais de 4, o intervalo. */
export function rotuloPeriodos(chaves: string[]): string {
    const unicas = [...new Set(chaves)].sort();
    if (unicas.length === 0) return "";
    const primeira = unicas[0];
    const ultima = unicas[unicas.length - 1];
    if (unicas.length > 4) {
        const intervalo = `${rotuloPeriodo(primeira)} a ${rotuloPeriodo(ultima)}`;
        // Com um buraco no meio, o intervalo sozinho prometeria meses que não estão ali.
        const seguidos = mesesDesdeOZero(ultima) - mesesDesdeOZero(primeira) === unicas.length - 1;
        return seguidos ? intervalo : `${unicas.length} períodos, de ${intervalo}`;
    }
    if (primeira.slice(0, 4) === ultima.slice(0, 4)) return doMesmoAno(unicas);
    return emLista(unicas.map(rotuloPeriodo));
}

/**
 * Todos os períodos, sem resumir nenhum: "01, 03 e 05/2025", um trecho para cada ano. O repetido fica à parte, com a
 * conta: "01/2024 (2 bases)". Intervalo, só com mais de 4 meses, sem buraco e sem repetido.
 */
export function cadaPeriodo(chaves: string[]): string[] {
    const quantas = (chave: string) => chaves.filter((c) => c === chave).length;
    const unicas = [...new Set(chaves)].sort();
    const seguidos = unicas.length > 4 && mesesDesdeOZero(unicas[unicas.length - 1]) - mesesDesdeOZero(unicas[0]) === unicas.length - 1;
    if (seguidos && unicas.length === chaves.length) return [rotuloPeriodos(unicas)];

    const trechos: string[][] = [];
    for (const chave of unicas) {
        const anterior = trechos[trechos.length - 1];
        const cabe = anterior && anterior[0].slice(0, 4) === chave.slice(0, 4) && quantas(anterior[0]) === 1 && quantas(chave) === 1;
        if (cabe) anterior.push(chave);
        else trechos.push([chave]);
    }
    return trechos.map((t) => (quantas(t[0]) > 1 ? `${rotuloPeriodo(t[0])} (${quantas(t[0])} bases)` : doMesmoAno(t)));
}

// Mês e ano, nas duas ordens, sem encostar em outro dígito. O lookahead acha também os que se sobrepõem.
const MES = "(1[0-2]|0?[1-9])";
const ANO = "((?:19|20)[0-9]{2})";
const SEPARADOR = "([-_./ ]?)";
const MES_E_ANO = new RegExp(`(?<![0-9])(?=((?:${MES}${SEPARADOR}${ANO}|${ANO}${SEPARADOR}${MES})(?![0-9])))`, "g");

/** Cada mês e ano escrito no nome. `data`: é pedaço de uma data completa, e não um período. */
function mesesNoNome(nome: string) {
    const datas: Array<[number, number]> = [];
    const meses = [...nome.matchAll(MES_E_ANO)].flatMap((m) => {
        const [, texto, mesAntes, sepAntes, anoDepois, anoAntes, sepDepois, mesDepois] = m;
        const mes = mesAntes ?? mesDepois;
        const separador = mesAntes ? sepAntes : sepDepois;
        // Colado, só com o mês em dois dígitos: "12025" não é janeiro.
        if (!separador && mes.length < 2) return [];
        const antes = nome.slice(0, m.index);
        const depois = nome.slice(m.index + texto.length);
        // Data: o dia vem ligado pelo mesmo separador (DD-MM-AAAA ou AAAA-MM-DD).
        const [vizinho, dia] = mesAntes
            ? [antes.slice(-1), /(?<![0-9])[0-9]{1,2}$/.exec(antes.slice(0, -1))]
            : [depois.charAt(0), /^[0-9]{1,2}(?![0-9])/.exec(depois.slice(1))];
        const inicio = m.index;
        const fim = inicio + texto.length;
        if (separador && vizinho === separador && dia) {
            const resto = dia[0].length + 1;
            datas.push(mesAntes ? [inicio - resto, fim] : [inicio, fim + resto]);
        }
        return [{ inicio, fim, mes, ano: anoDepois ?? anoAntes, separador, antes, depois, anoPrimeiro: !mesAntes }];
    });
    // O que encosta numa data é leitura dela: em "12-2025_05-01-2026", "2025_05" não é maio.
    return meses.map((p) => ({ ...p, data: datas.some(([de, ate]) => p.inicio < ate && de < p.fim) }));
}

// "01 a 12 2025", "10-11/2025", "10, 11-2025": o outro mês está ligado por palavra, traço, barra ou
// pontuação de lista. Só o espaço não liga: "empresa 2 12-2025" é dezembro.
const LIGACAO = "(?:[\\s_.-]+(?:a|à|ao|e|até|ate)[\\s_.-]+|[\\s_]*[-–—/&,+][\\s_]*)";
// Em "parte 1 de 2 - 12-2025", o 2 é o total das partes, e não um mês.
const MES_ANTES = new RegExp(`(?<![0-9])(?<![0-9]\\s+de\\s+)([0-9]{1,2})${LIGACAO}$`, "i");
// Depois do ano primeiro, o "_" também liga: "2025-10_11".
const MES_DEPOIS = new RegExp(`^(?:${LIGACAO}|_)([0-9]{1,2})(?![0-9])`, "i");
const OUTRO = `(?:[0-9]{1,2}[-_./ ]?${ANO}|${ANO}[-_./ ]?[0-9]{1,2})`;
const LIGADO_ANTES = new RegExp(`${OUTRO}${LIGACAO}$`, "i");
const LIGADO_DEPOIS = new RegExp(`^${LIGACAO}${OUTRO}`, "i");

/** O outro mês do intervalo de que `p` faz parte: 10, em "10 e 11-2025". */
function mesLigado(p: ReturnType<typeof mesesNoNome>[number]): number | null {
    const outro = Number((p.anoPrimeiro ? MES_DEPOIS.exec(p.depois) : MES_ANTES.exec(p.antes))?.[1]);
    return outro >= 1 && outro <= 12 ? outro : null;
}

/** O período que o nome do arquivo diz, como "12/2025". Na dúvida, "": sugestão errada é pior que nenhuma. */
export function periodoDoNome(arquivo: string): string {
    const achados = new Set<string>();
    // "1-2025" não basta para sugerir, mas é outro período se o nome já diz um.
    const soltos: string[] = [];
    for (const p of mesesNoNome(arquivo.normalize("NFC"))) {
        // Data completa costuma ser o dia da exportação, e uma sugestão errada passa sem ser notada.
        if (p.data) continue;
        if (p.mes.length < 2) {
            // "2.1.2025" pode ser conta: com ponto, só vale ligado a outro período, como em "1.2025 a 12-2025".
            const ligado = LIGADO_ANTES.test(p.antes) || LIGADO_DEPOIS.test(p.depois);
            if (ligado || (!p.anoPrimeiro && /[-/]/.test(p.separador))) soltos.push(`0${p.mes}/${p.ano}`);
            continue;
        }
        if ((mesLigado(p) ?? Number(p.mes)) !== Number(p.mes)) return "";
        achados.add(`${p.mes}/${p.ano}`);
    }
    return achados.size && new Set([...achados, ...soltos]).size === 1 ? [...achados][0] : "";
}

/** O nome cita algum mês e ano que não é `periodo`. Vale também o que não basta para sugerir: aqui só se pede para conferir. */
export function citaOutroPeriodo(arquivo: string, periodo: string): boolean {
    const chave = chaveDoPeriodo(periodo);
    return mesesNoNome(arquivo.normalize("NFC")).some(
        (p) => !p.data && [Number(p.mes), mesLigado(p)].some((mes) => mes !== null && chaveDoPeriodo(`${mes}/${p.ano}`) !== chave),
    );
}

// O traço de "10-11/2025". Em "Filial 3 - 12/2025", o 3 é número de outra coisa.
const TRACO_DO_INTERVALO = new RegExp(
    `(?<![0-9])(?<![0-9]\\s+de\\s+)(?:(1[0-2]|0[1-9])(?:[-_./ ]${ANO})?[\\s_]*|([1-9])(?:[-_./ ]${ANO})?)[-–—][\\s_]*$`,
);

/** Tira do fim do nome o período da própria base. Data completa fica inteira. */
function semOPeriodo(nome: string, chave: string | null): string {
    const inteiro = nome.trim();
    const semParentese = inteiro.replace(/\s*\)$/, "");
    const final = mesesNoNome(semParentese).find((p) => p.fim === semParentese.length);
    if (!final || final.data || `${final.ano}-${final.mes.padStart(2, "0")}` !== chave) return inteiro;
    const antes = inteiro.slice(0, final.inicio);
    // "(v 12-2025)" guarda mais que o período: tirar só o fim deixaria o parêntese aberto.
    if (semParentese !== inteiro && !/\(\s*$/.test(antes)) return inteiro;
    // Sem o traço, "Razão 10-11/2025" viraria "Razão 10", que é outro mês.
    const [, mes, anoDoMes, mesCurto, anoDoCurto] = TRACO_DO_INTERVALO.exec(antes) ?? [];
    const outro = mes ?? mesCurto;
    if (outro && `${anoDoMes ?? anoDoCurto ?? final.ano}-${outro.padStart(2, "0")}` !== chave) return inteiro;
    return antes.replace(/[\s_.,–—-]*(\(\s*)?$/, "");
}

const LIMITE = 80;

/** Corta na última palavra inteira que cabe; sem espaço, no tamanho. */
function cortar(texto: string, cabe: number): string {
    if (texto.length <= cabe) return texto;
    const espaco = texto.lastIndexOf(" ", cabe);
    return texto.slice(0, espaco > 0 ? espaco : cabe).replace(/[\s+_.,–—-]+$/, "");
}

/** "Razão 223 Fornecedores 10 e 11/2025", até 80 caracteres. O corte sai do nome, nunca do período. */
export function nomeSugerido(bases: Array<{ nome: string; periodoChave: string | null }>): string {
    const nomes = new Set(bases.map((b) => semOPeriodo(b.nome, b.periodoChave)).filter(Boolean));
    const periodos = rotuloPeriodos(bases.flatMap((b) => b.periodoChave ?? []));
    const nome = cortar([...nomes].join(" + "), periodos ? LIMITE - periodos.length - 1 : LIMITE);
    return [nome, periodos].filter(Boolean).join(" ");
}
