"""Duas coisas ao mesmo tempo, uma vez em cada ordem que pode acontecer."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from threading import Event, Thread, current_thread
from time import monotonic, sleep
from typing import Any

from cenario import Cenario

from altool.services import versoes

PRAZO = 20.0

Tarefa = Callable[[], Any]
# (cenário, a principal, a que entra no meio, a conferência com o que esta devolveu ou levantou)
Montagem = tuple[Cenario, Tarefa, Tarefa, Callable[[Any], None]]


class _Espia:
    """A conexão, chamando `passo` depois de criar uma tabela."""

    def __init__(self, con: Any, passo: Callable[[str], None]) -> None:
        self._con, self._passo = con, passo

    def __getattr__(self, nome: str) -> Any:
        return getattr(self._con, nome)

    def execute(self, sql: str, *args: Any) -> Any:
        r = self._con.execute(sql, *args)
        if sql.lstrip().startswith("CREATE TABLE"):
            self._passo("tabela criada")
        return r


def _no_passo(
    c: Cenario, monkeypatch: Any, n: int, principal: Tarefa, outra: Tarefa, *, pausa: bool,
    ler_com_trava: bool,
) -> Any:
    """Roda `principal` e, no passo `n` dela, `outra` em outra thread.

    Se nesse passo a trava dos dados é da `principal`, `outra` anda até precisar dela e entra assim
    que ela for solta. Com `pausa`, `outra` para depois de gravar numa tabela, antes de anotar nos
    metadados, e a `principal` anda até onde der. Devolve (o nome do passo, o que `outra` devolveu ou
    levantou), ou None se `principal` acabou antes.
    """
    use, tx, alterar = c.data.use, c.store.tx, versoes.alterar
    dona, esperando, pausada, parou = current_thread(), Event(), Event(), Event()
    estado: dict[str, Any] = {"passo": -1, "travas": 0, "gravando": 0, "nome": None, "saida": None}

    def rodar() -> None:
        try:
            estado["saida"] = outra()
        except Exception as erro:
            estado["saida"] = erro

    t = Thread(target=rodar, daemon=True)

    def olhar(nome: str) -> None:
        if current_thread() is not dona:
            return
        estado["passo"] += 1
        if estado["passo"] == n:
            estado["nome"] = nome
            t.start()
        if estado["nome"] is None:
            return
        if estado["travas"]:
            _ate(lambda: not t.is_alive() or esperando.is_set())
        else:
            _ate(lambda: not t.is_alive() or pausada.is_set())

    @contextmanager
    def usar() -> Iterator[Any]:
        if current_thread() is not dona:
            esperando.set()
            with use() as con:
                yield con
            return
        if not estado["travas"]:
            olhar("antes da trava")
            if estado["nome"]:
                parou.set()
        with use() as con:
            estado["travas"] += 1
            try:
                yield _Espia(con, olhar)
            finally:
                estado["travas"] -= 1
        if not estado["travas"]:
            olhar("trava solta")

    @contextmanager
    def alterar_e_parar(*args: Any, **kwargs: Any) -> Iterator[str]:
        with alterar(*args, **kwargs) as tabela:
            yield tabela
        if pausa and current_thread() is not dona:
            pausada.set()
            assert parou.wait(PRAZO)

    @contextmanager
    def gravar() -> Iterator[Any]:
        minha = current_thread() is dona
        with tx() as con:
            estado["gravando"] += minha
            try:
                yield con
            finally:
                estado["gravando"] -= minha
        # Dentro de outra transação nada foi gravado ainda, e `outra` não conseguiria entrar.
        if not (minha and estado["gravando"]):
            olhar("metadados gravados")

    def consultar(consulta: Callable[..., Any]) -> Callable[..., Any]:
        def feita(*args: Any) -> Any:
            r = consulta(*args)
            if (ler_com_trava or not estado["travas"]) and not estado["gravando"]:
                olhar("metadados lidos")
            return r

        return feita

    with monkeypatch.context() as m:
        m.setattr(c.data, "use", usar)
        m.setattr(c.store, "tx", gravar)
        m.setattr(versoes, "alterar", alterar_e_parar)
        for nome in ("query_one", "query_all"):
            m.setattr(c.store, nome, consultar(getattr(c.store, nome)))
        principal()
        parou.set()
        if estado["nome"] is None:
            return None
        t.join(PRAZO)
        assert not t.is_alive()
    return estado["nome"], estado["saida"]


def _ate(aconteceu: Callable[[], bool]) -> None:
    fim = monotonic() + PRAZO
    while not aconteceu():
        assert monotonic() < fim, "as duas pararam"
        sleep(0.0005)


def em_cada_passo(
    tmp_path: Path, monkeypatch: Any, montar: Callable[[Path], Montagem], *, pausa: bool = False,
    ler_com_trava: bool = False,
) -> None:
    """Monta tudo de novo para cada passo da principal, e confere no fim de cada vez.

    `ler_com_trava`: cada leitura dos metadados é um passo também com a trava dos dados. Só serve
    quando `outra` não precisa dessa trava.
    """
    erros, n = [], 0
    while True:
        pasta = tmp_path / str(n)
        pasta.mkdir()
        c, principal, outra, conferir = montar(pasta)
        feito = _no_passo(
            c, monkeypatch, n, principal, outra, pausa=pausa, ler_com_trava=ler_com_trava)
        if feito is None:
            break
        try:
            conferir(feito[1])
        except Exception as erro:
            erros.append(f"passo {n}, {feito[0]}: {' '.join(str(erro).split())[:160]}")
        c.data.close()
        c.store.close()
        n += 1
    assert n, "a principal não tem passo nenhum"
    assert not erros, f"{len(erros)} de {n} ordens:\n" + "\n".join(erros)
