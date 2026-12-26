"""A busca da regra fora da requisição: uma por vez, sem travar o app, e que dá para cancelar.

Só a última fica guardada, em memória. Ela dá lugar ao trabalho das filas: espera o que está em
andamento e, se outro começa no meio, termina cancelada.
"""

from __future__ import annotations

import logging
import sqlite3
import threading
import uuid
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

import duckdb

from ..engine.data_store import DuckDBStore
from ..engine.notas_da_chave import Par
from ..metadata.store import MetadataStore
from .jobs import EM_ANDAMENTO, FILAS, SEM_MEMORIA, faltou_memoria
from .sugestao_de_regra import SemProposta, SugestaoDeRegra

_CONFERIR = 0.25  # segundos entre uma olhada nas filas e a outra
_INTERROMPER = 0.02  # e entre uma interrupção e a outra, até a consulta parar

# O que dizer enquanto se espera, e quando um começa no meio.
_CONCILIACAO = ("Esperando a conciliação em andamento terminar",
                "Uma conciliação começou. Procure de novo quando ela terminar.")
_OUTRO_TRABALHO = ("Esperando o trabalho em andamento terminar",
                   "Outro trabalho começou. Procure de novo quando ele terminar.")
_FALHA = "Não deu para procurar a regra. Tente de novo."


class _Cancelada(Exception):
    """Alguém cancelou: não há mais o que fazer."""


class _Busca:
    """O andamento de uma busca. O primeiro fim que ela tem é o que vale."""

    def __init__(self) -> None:
        self.id = uuid.uuid4().hex
        self.cancelada = threading.Event()
        self._trava = threading.Lock()
        self._con: duckdb.DuckDBPyConnection | None = None
        self._estado: dict[str, Any] = {
            "estado": "esperando", "etapa": "Preparando a busca", "proposta": None, "erro": None,
            "codigo": None}
        self._acabou = False

    def ver(self) -> dict[str, Any]:
        with self._trava:
            return dict(self._estado)

    def andar(self, estado: str, etapa: str) -> None:
        with self._trava:
            if self.cancelada.is_set():
                raise _Cancelada
            self._estado.update(estado=estado, etapa=etapa)

    def terminar(
        self, estado: str, *, proposta: dict[str, Any] | None = None, erro: str | None = None,
        codigo: str | None = None,
    ) -> None:
        with self._trava:
            self._terminar(estado, proposta, erro, codigo)

    def cancelar(self, erro: str | None = None) -> None:
        with self._trava:
            self._terminar("cancelada", None, erro)
            self.cancelada.set()
            self._interromper()

    def interromper(self) -> None:
        with self._trava:
            self._interromper()

    @contextmanager
    def lendo(self, con: duckdb.DuckDBPyConnection) -> Iterator[None]:
        """Enquanto dura, `con` é a consulta a interromper. Saia antes de fechá-la."""
        with self._trava:
            if self.cancelada.is_set():
                raise _Cancelada
            self._con = con
        try:
            yield
        finally:
            with self._trava:
                self._con = None

    def _terminar(self, estado: str, proposta: dict[str, Any] | None, erro: str | None,
                  codigo: str | None = None) -> None:
        if not self._acabou:
            self._acabou = True
            self._estado = {"estado": estado, "etapa": None, "proposta": proposta, "erro": erro,
                            "codigo": codigo}

    def _interromper(self) -> None:
        if self._con is not None:
            self._con.interrupt()


class Buscas:
    def __init__(self, store: MetadataStore, data: DuckDBStore, sugestao: SugestaoDeRegra) -> None:
        self._store = store
        self._data = data
        self._sugestao = sugestao
        self._trava = threading.Lock()
        self._vez = threading.Lock()  # de quem está com o cursor aberto
        self._ultima: _Busca | None = None
        self._thread: threading.Thread | None = None

    def comecar(
        self, a: list[int], b: list[int], chave: list[Par] | None = None, valor: Par | None = None
    ) -> str:
        """Cancela a anterior e devolve o id da nova. SemProposta se falta base lida num lado."""
        self._sugestao.escolher_bases(a, b)
        busca = _Busca()
        thread = threading.Thread(target=self._rodar, args=(busca, a, b, chave, valor),
                                  name="sugestao-de-regra", daemon=True)
        with self._trava:
            thread.start()  # antes: se falha, a anterior continua sendo a última
            if self._ultima:
                self._ultima.cancelar()
            self._ultima, self._thread = busca, thread
        return busca.id

    def ver(self, busca: str) -> dict[str, Any] | None:
        achada = self._achar(busca)
        return achada.ver() if achada else None

    def cancelar(self, busca: str) -> None:
        if achada := self._achar(busca):
            achada.cancelar()

    def parar(self) -> None:
        """Ao fechar o app. A última só tem a vez depois que as outras fecharam o cursor."""
        with self._trava:
            busca, thread = self._ultima, self._thread
        if busca and thread:
            busca.cancelar()
            thread.join(timeout=2.0)

    def _achar(self, busca: str) -> _Busca | None:
        with self._trava:
            return self._ultima if self._ultima and self._ultima.id == busca else None

    def _rodar(self, busca: _Busca, a: list[int], b: list[int], chave: list[Par] | None,
               valor: Par | None) -> None:
        try:
            with self._vez:
                self._esperar(busca)
                proposta = self._procurar(busca, a, b, chave, valor)
            busca.terminar("pronta", proposta=proposta)
        except _Cancelada:
            pass
        except SemProposta as e:
            busca.terminar("falhou", erro=str(e), codigo=e.codigo)
        except Exception as e:
            if busca.cancelada.is_set():  # a consulta interrompida falha
                return
            if not faltou_memoria(e):  # só o tipo: a mensagem pode ter dado do cliente
                logging.getLogger(__name__).warning(
                    "A busca da regra falhou (%s)", type(e).__name__)
            busca.terminar("falhou", erro=SEM_MEMORIA if faltou_memoria(e) else _FALHA)

    def _esperar(self, busca: _Busca) -> None:
        while trabalho := self._trabalho():
            busca.andar("esperando", trabalho[0])
            busca.cancelada.wait(_CONFERIR)
        busca.andar("procurando", "Preparando a busca")

    def _procurar(self, busca: _Busca, a: Sequence[int], b: Sequence[int],
                  chave: list[Par] | None, valor: Par | None) -> dict[str, Any]:
        # Só agora: a base que acabou de ser lida durante a espera também conta.
        bases = self._sugestao.escolher_bases(a, b)
        saiu = threading.Event()
        with self._data.ler() as con, busca.lendo(con):
            threading.Thread(target=self._vigiar, args=(busca, saiu), name="vigia-da-sugestao",
                             daemon=True).start()
            try:
                return self._sugestao.montar(
                    con, bases.a, bases.b, chave=chave, valor=valor, aviso=bases.aviso,
                    andamento=lambda etapa: busca.andar("procurando", etapa))
            finally:
                saiu.set()

    def _vigiar(self, busca: _Busca, saiu: threading.Event) -> None:
        """Cancela quando outro trabalho começa, e interrompe até a busca sair.

        Uma interrupção só não basta: a que cai entre duas consultas se perde.
        """
        while not saiu.wait(_INTERROMPER if busca.cancelada.is_set() else _CONFERIR):
            if busca.cancelada.is_set():
                busca.interromper()
                continue
            try:
                trabalho = self._trabalho()
            except sqlite3.Error:  # confere de novo na próxima volta
                continue
            if trabalho:
                busca.cancelar(trabalho[1])

    def _trabalho(self) -> tuple[str, str] | None:
        """O que há nas filas, com a conciliação antes."""
        ocupadas = {r["fila"] for r in self._store.query_all(
            " UNION ALL ".join(f"SELECT '{fila}' AS fila WHERE EXISTS "
                               f"(SELECT 1 FROM {fila} WHERE status IN (?, ?))" for fila in FILAS),
            EM_ANDAMENTO * len(FILAS))}
        if not ocupadas:
            return None
        return _CONCILIACAO if "jobs_conciliacao" in ocupadas else _OUTRO_TRABALHO
