import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Aviso } from "./resultado/SemResultado";

const NotFound = () => (
    <Aviso titulo="Esta página não existe">
        <p>O endereço está errado, ou a página mudou de lugar.</p>
        <Button asChild variant="outline" className="mt-4 h-9 px-3">
            <Link to="/">Ir para Conciliações</Link>
        </Button>
    </Aviso>
);

export default NotFound;
