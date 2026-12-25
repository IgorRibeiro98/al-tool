/** O que o backend lê (`engine/ingest.py`). */
const EXTENSOES = [".xlsx", ".xlsb", ".xls", ".csv", ".txt"];

/** Para o `accept` da escolha de arquivos. */
export const ACEITOS = EXTENSOES.join(",");
export const FORMATOS = "XLSX, XLSB, XLS, CSV ou TXT";

export const extensao = (nome: string) => /\.[^.]*$/.exec(nome)?.[0].toLowerCase() ?? "";
export const aceito = (nome: string) => EXTENSOES.includes(extensao(nome));
