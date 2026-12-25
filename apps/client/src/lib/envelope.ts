/** As listas de `/configs` vêm sozinhas; as outras, dentro de `data`. */
export const semEnvelope = <T,>(resposta: { data: unknown }) => {
    const { data } = resposta as { data: { data?: T } & T };
    return (data?.data ?? data) as T;
};
