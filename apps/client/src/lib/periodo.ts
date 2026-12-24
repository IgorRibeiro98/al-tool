/** "2025-12" → "12/2025" */
export function rotuloPeriodo(chave: string): string {
    const [ano, mes] = chave.split("-");
    return `${mes}/${ano}`;
}

const emLista = (itens: string[]) =>
    itens.length < 2 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`;

const mesesDesdeOZero = (chave: string) => Number(chave.slice(0, 4)) * 12 + Number(chave.slice(5));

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
    if (unicas.length > 1 && primeira.slice(0, 4) === ultima.slice(0, 4)) {
        return `${emLista(unicas.map((c) => c.slice(5)))}/${primeira.slice(0, 4)}`;
    }
    return emLista(unicas.map(rotuloPeriodo));
}

// Mês e ano não colados a outro dígito. O lookahead acha também os que se sobrepõem.
const NO_NOME = /(?<![0-9])(?=((?:(0[1-9]|1[0-2])([-_. ]?)((?:19|20)[0-9]{2})|((?:19|20)[0-9]{2})([-_. ]?)(0[1-9]|1[0-2]))(?![0-9])))/g;
const LIGACAO = "[\\s_.-]+(?:a|e|até)[\\s_.-]+";
const NUMERO_ANTES = new RegExp(`(?<![0-9])([0-9]{1,2})(?:${LIGACAO}|[^0-9a-z]+)$`, "i");
const LIGADO_ANTES = new RegExp(`(?<![0-9])([0-9]{1,2})${LIGACAO}$`, "i");
const NUMERO_DEPOIS = new RegExp(`^(?:${LIGACAO}|[^0-9a-z]+)([0-9]{1,2})(?![0-9])`, "i");

/** O número vizinho é outro mês: pode ser um intervalo, ou dia e mês trocados. */
const outroMes = (vizinho: RegExpExecArray | null, mes: string) => {
    const n = Number(vizinho?.[1]);
    return n >= 1 && n <= 12 && n !== Number(mes);
};

/** O período que o nome do arquivo diz, como "12/2025". Na dúvida, "": sugestão errada é pior que nenhuma. */
export function periodoDoNome(arquivo: string): string {
    const nome = arquivo.normalize("NFC");
    const achados = new Set<string>();
    for (const m of nome.matchAll(NO_NOME)) {
        const [, texto, mesAntes, separador, anoDepois, anoAntes, , mesDepois] = m;
        const mes = mesAntes ?? mesDepois;
        const antes = nome.slice(0, m.index);
        const depois = nome.slice(m.index + texto.length);
        if (mesAntes) {
            if (outroMes((separador ? NUMERO_ANTES : LIGADO_ANTES).exec(antes), mes)) return "";
        } else {
            // 2025-12-01 é data ISO e não deixa dúvida.
            const iso = texto[4] === "-" && /^-[0-9]{2}(?![0-9])/.test(depois);
            if (!iso && outroMes(NUMERO_DEPOIS.exec(depois), mes)) return "";
        }
        achados.add(`${mes}/${anoDepois ?? anoAntes}`);
    }
    return achados.size === 1 ? [...achados][0] : "";
}

// O período no fim do nome, de qualquer jeito aceito, com o que o separa.
const NO_FIM = /[\s_.,–—-]*\(?(?<![0-9])(?:([0-9]{1,2})[-_./ ]?((?:19|20)[0-9]{2})|((?:19|20)[0-9]{2})[-_./ ]?([0-9]{1,2}))\)?\s*$/;

function semOPeriodo(nome: string, chave: string | null): string {
    const m = chave ? NO_FIM.exec(nome) : null;
    if (!m) return nome.trim();
    const escrito = `${m[2] ?? m[3]}-${(m[1] ?? m[4]).padStart(2, "0")}`;
    return (escrito === chave ? nome.slice(0, m.index) : nome).trim();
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
