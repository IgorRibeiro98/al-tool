const simples = (texto: string) =>
    texto
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase();

/** `procurado` está em `texto`, sem ligar para acento, maiúscula nem espaço nas pontas do que se procura. */
export const contem = (texto: string, procurado: string) => simples(texto).includes(simples(procurado.trim()));
