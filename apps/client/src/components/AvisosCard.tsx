import type { FC } from 'react';
import { ListaDeAvisos } from '@/components/ListaDeAvisos';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAvisos } from '@/hooks/useAvisos';
import type { EscopoAviso } from '@/services/avisosService';

const AvisosCard: FC<{ escopo: EscopoAviso; id: number }> = (props) => {
    const { data, isError } = useAvisos(props.escopo, props.id);
    if (!data && !isError) return null;

    return (
        <Card>
            <CardHeader>
                <CardTitle>Avisos sobre os dados</CardTitle>
            </CardHeader>
            <CardContent>
                <ListaDeAvisos {...props} />
            </CardContent>
        </Card>
    );
};

export default AvisosCard;
