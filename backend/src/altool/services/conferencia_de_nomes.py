"""O que as regras de uma conciliação usam nas bases do mês, quando os cabeçalhos mudam.

A regra guarda o nome interno de cada coluna. Aqui se lista quem usa cada uma, com que papel, e
quem é o dono dela (`services.nomes_de_coluna`): é com o dono que os outros nomes ficam.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from ..domain.chaves import colunas_na_b
from ..engine.data_store import DuckDBStore
from ..metadata.store import MetadataStore
from . import colunas_valor, fotografia
from .nomes_de_coluna import Dono, lembrados
from .titulos import titulo_unico

# Por lado: o campo da base na regra de conciliação.
_BASE_DA_REGRA = {"base_a": "base_contabil_id", "base_b": "base_fiscal_id"}


@dataclass(frozen=True)
class Uso:
    coluna: str  # como está na regra: "abs_valor"
    fonte: str  # de onde ela sai: "valor". É a que se procura, se mostra e se lembra
    efeito: str | None  # ABS, INVERTER, MESMO; None se não é derivada
    titulo: str  # o da fonte, na base da regra
    papel: str  # "valor", "soma", "cancelamento", "chave" ou "estorno"
    lugar: str | None  # "CHAVE_1" ou "estorno": ali, duas colunas da regra não vão na mesma da base
    regra: str  # "conciliacao", "estorno" ou "cancelamento"
    dono: Dono
    dinheiro: bool


@dataclass(frozen=True)
class _NaRegra:
    """Um uso antes de se olhar a base da regra."""

    coluna: str
    papel: str
    lugar: str | None
    regra: str
    dono: Dono
    base_id: int | None  # a base com que a regra foi criada


class Conferencia:
    def __init__(
        self, store: MetadataStore, data: DuckDBStore, fotos: fotografia.Fotografo
    ) -> None:
        self._store = store
        self._data = data
        self._fotos = fotos

    def usos(self, job: Any, lado: str) -> list[Uso]:
        """Cada coluna que as etapas do job usam no `lado`, uma vez por papel; sem o mapeamento.

        `job` é o lido por `Fotografo.com_regra`; `lado`, "base_a" ou "base_b".
        """
        titulos = self._fotos.titulos_da_regra(job, lado)
        return [self._uso(x, lado, titulos) for x in self._nas_regras(job, lado) if x.coluna]

    def _nas_regras(self, job: Any, lado: str) -> Iterator[_NaRegra]:
        etapas = fotografia.etapas(job)
        campo = _BASE_DA_REGRA[lado]
        da_conciliacao = None
        if fotografia.CONCILIACAO in etapas:
            regra = job["regra"]
            da_conciliacao = regra[campo]
            yield from self._da_conciliacao(regra, lado, da_conciliacao)

        # O estorno é feito só na Base A, e o cancelamento só na B.
        etapa, colunas = {
            "base_a": (fotografia.ESTORNO, (("coluna_a", "estorno", "estorno"),
                                            ("coluna_b", "estorno", "estorno"),
                                            ("coluna_soma", "soma", "estorno"))),
            "base_b": (fotografia.CANCELAMENTO, (("coluna_indicador", "cancelamento", None),)),
        }[lado]
        config = self._fotos.regra_da_etapa(job, etapa)
        if config is None:
            return
        for nome, papel, lugar in colunas:
            # Regra sem base: a da conciliação, como nos títulos.
            yield _NaRegra(config[nome], papel, lugar, etapa, (etapa, int(config["id"])),
                           config["base_id"] or da_conciliacao)

    @staticmethod
    def _da_conciliacao(regra: Any, lado: str, base_id: int | None) -> Iterator[_NaRegra]:
        propria: Dono = ("conciliacao", int(regra["id"]))
        chave = {"base_a": "contabil_key", "base_b": "fiscal_key"}[lado]
        cadastradas = {k["key_identifier"]: (k["keys_pair"] or k).get(chave)
                       for k in regra["keys"]}
        for kid, de_a in regra["chaves_contabil"].items():
            de_b = colunas_na_b(de_a, regra["chaves_fiscal"].get(kid))
            if not (de_a and de_b):  # como em `fotografia`, essa chave não entra
                continue
            cadastrada = cadastradas.get(kid)
            # Chave que já não existe, ou regra antiga sem chave: a dona é a regra.
            dono = (("chave", int(cadastrada["id"]))
                    if cadastrada and cadastrada["columns"] else propria)
            for coluna in de_a if lado == "base_a" else de_b:
                yield _NaRegra(coluna, "chave", kid, "conciliacao", dono, base_id)
        valor = regra["coluna_conciliacao_contabil" if lado == "base_a"
                      else "coluna_conciliacao_fiscal"]
        yield _NaRegra(valor, "valor", None, "conciliacao", propria, base_id)

    def _uso(self, x: _NaRegra, lado: str, titulos: dict[str, str]) -> Uso:
        # Vazio se a base da regra foi excluída.
        listadas = {str(r["sqlite_name"]): dict(r) for r in self._store.query_all(
            "SELECT sqlite_name, do_app, derivada, is_monetary FROM base_columns "
            "WHERE base_id=?", (x.base_id,))}
        valor = colunas_valor.atual(self._store, x.base_id) if x.base_id else None
        fonte, efeito = colunas_valor.origem(x.coluna, lado[-1], listadas, valor)
        if listadas:
            dinheiro = any(listadas[c]["is_monetary"] for c in (x.coluna, fonte) if c in listadas)
        else:
            nomes = lembrados(self._store, [x.dono], lado[-1]).get(fonte, [])
            dinheiro = any(n.dinheiro for n in nomes)
        return Uso(
            coluna=x.coluna, fonte=fonte, efeito=efeito,
            titulo=titulos.get(fonte) or titulo_unico(self._store, fonte),
            papel=x.papel, lugar=x.lugar, regra=x.regra, dono=x.dono, dinheiro=bool(dinheiro))
