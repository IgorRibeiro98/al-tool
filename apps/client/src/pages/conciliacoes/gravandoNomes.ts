import { createContext, useContext } from "react";

/**
 * Nomes de coluna estão sendo gravados. Até a resposta, nada do que define a pergunta muda: bases, etapas e regras.
 * Quem ignora a mudança é o `FormularioDaNova`; os controles só dizem que estão travados, sem perder o foco.
 */
const GravandoNomes = createContext(false);
export const GravandoNomesProvider = GravandoNomes.Provider;
export const useGravandoNomes = () => useContext(GravandoNomes);
