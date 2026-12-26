"""A busca da regra: espera a vez, sai do caminho dos outros trabalhos e pode ser cancelada."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Iterator
from pathlib import Path
from time import monotonic, sleep
from typing import Any

import duckdb
import pytest
from cenario import Cenario
from fastapi.testclient import TestClient
from passos import PRAZO

from altool.api.app import create_app
from altool.services.buscas import Buscas
from altool.services.jobs import FILAS, SEM_MEMORIA
from altool.services.keys import KeysService
from altool.services.sugestao_de_regra import (
    ColunaSumiu,
    Escolhidas,
    SemProposta,
    SugestaoDeRegra,
)

SEM_FIM = "SELECT sum(x.range * y.range) FROM range(10000000) x, range(1000000) y"
PROPOSTA = {"nome": "Razão × Livro"}
FALHA = "Não deu para procurar a regra. Tente de novo."
UMA_CONCILIACAO = "Uma conciliação começou. Procure de novo quando ela terminar."
OUTRO_TRABALHO = "Outro trabalho começou. Procure de novo quando ele terminar."


class _Sugestao:
    """No lugar da verdadeira: `ao_montar` diz o que a busca faz com a conexão."""

    def __init__(self, ao_montar: Callable[[Any], Any] = lambda _: None) -> None:
        self.ao_montar = ao_montar
        self.escolhidas = Escolhidas(1, 2, None)
        self.montando = threading.Event()
        self.saiu = threading.Event()
        self.pedidos: list[tuple[int, int, dict[str, Any]]] = []

    def escolher_bases(self, a: list[int], b: list[int]) -> Escolhidas:
        if not (a and b):
            raise SemProposta("Escolha uma base já lida de cada lado.")
        return self.escolhidas

    def montar(self, con: Any, a: int, b: int, *, andamento: Callable[[str], None],
               **pedido: Any) -> dict[str, Any]:
        self.pedidos.append((a, b, pedido))
        andamento("Comparando os valores")
        self.montando.set()
        try:
            self.ao_montar(con)
        finally:
            self.saiu.set()
        return PROPOSTA


@pytest.fixture
def c(tmp_path: Path) -> Cenario:
    return Cenario(tmp_path)


@pytest.fixture
def buscas(c: Cenario) -> Iterator[Callable[..., Buscas]]:
    criadas: list[Buscas] = []

    def criar(sugestao: Any) -> Buscas:
        criadas.append(Buscas(c.store, c.data, sugestao))
        return criadas[-1]

    yield criar
    for b in criadas:
        b.parar()


def _ate(aconteceu: Callable[[], bool]) -> None:
    fim = monotonic() + PRAZO
    while not aconteceu():
        assert monotonic() < fim, "não aconteceu no prazo"
        sleep(0.005)


def _fim(b: Buscas, busca: str) -> dict[str, Any]:
    visto: dict[str, Any] = {}

    def acabou() -> bool:
        visto.update(b.ver(busca) or {})
        return visto["estado"] not in ("esperando", "procurando")

    _ate(acabou)
    return visto


def _sem_fim(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(SEM_FIM).fetchall()


def _cancelada(erro: str | None = None) -> dict[str, Any]:
    return {"estado": "cancelada", "etapa": None, "proposta": None, "erro": erro,
            "codigo": None}


def _por_na_fila(c: Cenario, fila: str, status: str = "RUNNING") -> None:
    """Uma linha com o mínimo que a tabela exige."""
    with c.store.tx() as con:
        campos = {r["name"]: 1 for r in con.execute(f"PRAGMA table_info({fila})")
                  if r["notnull"] and r["dflt_value"] is None and not r["pk"]}
        campos["status"] = status  # type: ignore[assignment]
        con.execute(f"INSERT INTO {fila} ({', '.join(campos)}) "
                    f"VALUES ({', '.join('?' * len(campos))})", tuple(campos.values()))


def _esvaziar(c: Cenario, fila: str) -> None:
    with c.store.tx() as con:
        con.execute(f"UPDATE {fila} SET status='DONE'")


def test_pronta_com_a_proposta(c: Cenario, buscas: Any) -> None:
    notas, valores = [str(1000 + i) for i in range(120)], [7 * i + 5.25 for i in range(120)]
    a, b = (c.base(tipo, [["Nota", valor], *zip(notas, valores, strict=True)], periodo="01/2030")
            for tipo, valor in (("CONTABIL", "Montante"), ("FISCAL", "ICMS ST")))
    svc = buscas(SugestaoDeRegra(c.store, c.data, KeysService(c.store), c.configs))
    fim = _fim(svc, svc.comecar([a], [b]))
    assert (fim["estado"], fim["etapa"], fim["erro"]) == ("pronta", None, None)
    assert [(x["a"], x["b"]) for x in fim["proposta"]["chave"]] == [("nota", "nota")]
    assert fim["proposta"]["valor"]["opcoes"][0]["batem"] == 120


def test_leva_o_pedido_e_o_aviso(buscas: Any) -> None:
    s = _Sugestao()
    s.escolhidas = Escolhidas(3, 4, "A busca usou as bases de 01/2030.")
    svc = buscas(s)
    assert _fim(svc, svc.comecar([1, 3], [4], [("x", "y")], ("v", "w"))) == {
        "estado": "pronta", "etapa": None, "proposta": PROPOSTA, "erro": None, "codigo": None}
    assert s.pedidos == [(3, 4, {"chave": [("x", "y")], "valor": ("v", "w"),
                                 "aviso": "A busca usou as bases de 01/2030."})]


def test_diz_a_etapa(buscas: Any) -> None:
    solta = threading.Event()
    s = _Sugestao(lambda _: solta.wait(PRAZO))
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)
    assert svc.ver(busca) == {"estado": "procurando", "etapa": "Comparando os valores",
                              "proposta": None, "erro": None, "codigo": None}
    solta.set()


def test_sem_base_lida_nao_comeca_nem_cancela_a_anterior(buscas: Any) -> None:
    svc = buscas(_Sugestao())
    busca = svc.comecar([1], [2])
    with pytest.raises(SemProposta):
        svc.comecar([1], [])
    assert _fim(svc, busca)["estado"] == "pronta"


def test_a_segunda_cancela_a_primeira(buscas: Any) -> None:
    """E só abre o cursor dela depois que a outra saiu, sem segurar quem pediu."""
    solta, primeira, segunda = threading.Event(), threading.Event(), threading.Event()
    saidas = []

    def montar(_: Any) -> None:
        if not primeira.is_set():
            primeira.set()
            solta.wait(PRAZO)  # como um passo que a interrupção não alcança
            saidas.append("primeira")
        else:
            segunda.set()
            saidas.append("segunda")

    svc = buscas(_Sugestao(montar))
    antiga = svc.comecar([1], [2])
    assert primeira.wait(PRAZO)
    nova = svc.comecar([1], [2])  # voltou com a primeira ainda presa
    assert svc.ver(antiga) is None
    assert not segunda.wait(0.3)
    assert svc.ver(nova)["estado"] == "esperando" and not saidas
    solta.set()
    assert _fim(svc, nova)["estado"] == "pronta"
    assert saidas == ["primeira", "segunda"]


def test_pedidas_ao_mesmo_tempo_so_uma_fica(buscas: Any) -> None:
    """Com outra já consultando: uma consulta de cada vez, e só uma das pedidas chega ao fim."""
    solta, juntas, trava = threading.Event(), threading.Barrier(8), threading.Lock()
    dentro = [0, 0]  # agora e no máximo
    ids: list[str] = []

    def montar(_: Any) -> None:
        with trava:
            dentro[0] += 1
            dentro[1] = max(dentro)
        solta.wait(PRAZO)
        with trava:
            dentro[0] -= 1

    s = _Sugestao(montar)
    svc = buscas(s)
    antiga = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)

    def pedir() -> None:
        juntas.wait(PRAZO)
        ids.append(svc.comecar([1], [2]))

    pedidos = [threading.Thread(target=pedir, daemon=True) for _ in range(8)]
    for t in pedidos:
        t.start()
    for t in pedidos:
        t.join(PRAZO)
    assert len(set(ids)) == 8 and svc.ver(antiga) is None
    [ultima] = [x for x in ids if svc.ver(x)]
    sleep(0.2)  # tempo de sobra para uma segunda entrar
    solta.set()
    assert _fim(svc, ultima)["estado"] == "pronta"
    assert dentro == [0, 1] and len(s.pedidos) == 2


def test_a_que_nao_comeca_nao_toma_o_lugar(
    buscas: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Sem memória para a thread, a anterior segue, e fechar o app não quebra."""
    solta = threading.Event()
    s = _Sugestao(lambda _: solta.wait(PRAZO))
    svc = buscas(s)
    antiga = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)

    def sem_thread(_: threading.Thread) -> None:
        raise RuntimeError("can't start new thread")

    with monkeypatch.context() as m:
        m.setattr(threading.Thread, "start", sem_thread)
        with pytest.raises(RuntimeError):
            svc.comecar([1], [2])
    solta.set()
    assert _fim(svc, antiga)["estado"] == "pronta"
    svc.parar()


def test_cancelar_interrompe_a_consulta(buscas: Any) -> None:
    s = _Sugestao(_sem_fim)
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)
    svc.cancelar(busca)
    assert s.saiu.wait(2)
    svc.cancelar(busca)
    assert svc.ver(busca) == _cancelada()


def test_cancelar_entre_duas_consultas_para_a_seguinte(buscas: Any) -> None:
    """A interrupção que cai entre duas consultas se perde: ela tem de ser repetida."""
    parada, segue = threading.Event(), threading.Event()

    def montar(con: Any) -> None:
        con.execute("SELECT 1").fetchall()
        parada.set()
        segue.wait(PRAZO)
        _sem_fim(con)

    s = _Sugestao(montar)
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert parada.wait(PRAZO)
    svc.cancelar(busca)
    segue.set()
    assert s.saiu.wait(2)
    assert svc.ver(busca) == _cancelada()


def test_cancelada_antes_do_cursor_nao_consulta(c: Cenario, buscas: Any) -> None:
    abrindo, segue = threading.Event(), threading.Event()
    ler = c.data.ler

    def devagar() -> Any:
        abrindo.set()
        segue.wait(PRAZO)
        return ler()

    c.data.ler = devagar  # type: ignore[method-assign]
    s = _Sugestao()
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert abrindo.wait(PRAZO)
    svc.cancelar(busca)
    segue.set()
    svc.parar()  # espera a thread sair
    assert svc.ver(busca) == _cancelada() and not s.pedidos


def test_cancelada_nao_vira_pronta(buscas: Any) -> None:
    """Mesmo que o trabalho chegue ao fim sem notar."""
    segue = threading.Event()
    s = _Sugestao(lambda _: segue.wait(PRAZO))
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)
    svc.cancelar(busca)
    segue.set()
    svc.parar()
    assert s.saiu.is_set() and svc.ver(busca) == _cancelada()


def test_cancelar_nao_atinge_outra_conexao(c: Cenario, buscas: Any) -> None:
    s = _Sugestao(_sem_fim)
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)
    dentro, segue, lidos = threading.Event(), threading.Event(), []

    def outra() -> None:
        with c.data.use() as con:
            leitor = con.execute("SELECT * FROM range(3000000)")
            leitor.fetchone()
            dentro.set()
            segue.wait(PRAZO)
            lidos.append(1 + len(leitor.fetchall()))

    t = threading.Thread(target=outra, daemon=True)
    t.start()
    assert dentro.wait(PRAZO)
    svc.cancelar(busca)
    assert s.saiu.wait(2)
    svc.cancelar(busca)
    segue.set()
    t.join(PRAZO)
    assert lidos == [3000000]


def test_cancelar_so_o_id_dado(buscas: Any) -> None:
    svc = buscas(_Sugestao())
    busca = svc.comecar([1], [2])
    svc.cancelar("outra")
    assert _fim(svc, busca)["estado"] == "pronta"
    svc.cancelar(busca)  # já terminou: fica como está
    assert svc.ver(busca)["estado"] == "pronta"


@pytest.mark.parametrize("status", ["PENDING", "RUNNING"])
@pytest.mark.parametrize("fila", FILAS)
def test_espera_a_conciliacao_em_curso(c: Cenario, buscas: Any, fila: str, status: str) -> None:
    """E qualquer outro trabalho das filas."""
    _por_na_fila(c, fila, status)
    s = _Sugestao()
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    oque = "a conciliação" if fila == "jobs_conciliacao" else "o trabalho"
    _ate(lambda: svc.ver(busca)["etapa"] == f"Esperando {oque} em andamento terminar")
    assert svc.ver(busca)["estado"] == "esperando" and not s.pedidos
    s.escolhidas = Escolhidas(7, 8, None)  # uma base lida durante a espera
    _esvaziar(c, fila)
    assert _fim(svc, busca)["estado"] == "pronta"
    assert s.pedidos[0][:2] == (7, 8)


def test_cancelar_durante_a_espera(c: Cenario, buscas: Any) -> None:
    _por_na_fila(c, "jobs_conciliacao")
    s = _Sugestao()
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    svc.cancelar(busca)
    svc.parar()
    assert svc.ver(busca) == _cancelada() and not s.pedidos


@pytest.mark.parametrize("fila", FILAS)
def test_conciliacao_no_meio_cancela(c: Cenario, buscas: Any, fila: str) -> None:
    s = _Sugestao(_sem_fim)
    svc = buscas(s)
    busca = svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)
    _por_na_fila(c, fila, "PENDING")
    assert s.saiu.wait(2)
    assert svc.ver(busca) == _cancelada(
        UMA_CONCILIACAO if fila == "jobs_conciliacao" else OUTRO_TRABALHO)


def test_nao_segura_a_trava(c: Cenario, buscas: Any) -> None:
    solta, entrou = threading.Event(), threading.Event()

    def montar(con: Any) -> None:
        con.execute("SELECT 1").fetchall()
        solta.wait(PRAZO)

    s = _Sugestao(montar)
    svc = buscas(s)
    svc.comecar([1], [2])
    assert s.montando.wait(PRAZO)

    def usar() -> None:
        with c.data.use():
            entrou.set()

    threading.Thread(target=usar, daemon=True).start()
    assert entrou.wait(1) and not s.saiu.is_set()
    solta.set()


def _falhar(erro: Exception) -> Callable[[Any], None]:
    def montar(_: Any) -> None:
        raise erro
    return montar


def test_falha_nao_leva_dado_para_o_log(
    buscas: Any, caplog: pytest.LogCaptureFixture
) -> None:
    svc = buscas(_Sugestao(_falhar(duckdb.ConversionException("valor 'Cliente Inventado'"))))
    with caplog.at_level(logging.DEBUG):
        fim = _fim(svc, svc.comecar([1], [2]))
        svc.parar()
    assert fim == {"estado": "falhou", "etapa": None, "proposta": None, "erro": FALHA,
                   "codigo": None}
    assert "ConversionException" in caplog.text and "Inventado" not in caplog.text


@pytest.mark.parametrize("erro,texto,codigo", [
    (duckdb.OutOfMemoryException("x"), SEM_MEMORIA, None),
    (duckdb.IOException("Could not write file"), SEM_MEMORIA, None),
    (SemProposta("Nenhuma coluna liga estas duas bases."),
     "Nenhuma coluna liga estas duas bases.", None),
    (ColunaSumiu(), str(ColunaSumiu()), "COLUNA_SUMIU"),
])
def test_falha_com_motivo_conhecido(
    buscas: Any, caplog: pytest.LogCaptureFixture, erro: Exception, texto: str,
    codigo: str | None,
) -> None:
    svc = buscas(_Sugestao(_falhar(erro)))
    fim = _fim(svc, svc.comecar([1], [2]))
    assert (fim["estado"], fim["erro"], fim["codigo"]) == ("falhou", texto, codigo)
    assert not caplog.records


def test_fechar_o_app_para_a_busca(c: Cenario) -> None:
    app = create_app(c.store, c.data)
    s = _Sugestao(_sem_fim)
    app.state.buscas._sugestao = s
    with TestClient(app):
        busca = app.state.buscas.comecar([1], [2])
        assert s.montando.wait(PRAZO)
    assert s.saiu.is_set()
    assert app.state.buscas.ver(busca) == _cancelada()


def test_fechar_o_app_para_a_busca_que_espera(c: Cenario) -> None:
    app = create_app(c.store, c.data)
    svc, s = app.state.buscas, _Sugestao()
    svc._sugestao = s
    with TestClient(app):
        _por_na_fila(c, "jobs_conciliacao")
        busca = svc.comecar([1], [2])
        _ate(lambda: svc.ver(busca)["etapa"] == "Esperando a conciliação em andamento terminar")
    assert not svc._thread.is_alive() and not s.pedidos
    assert svc.ver(busca) == _cancelada()
