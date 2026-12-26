"""A regra que os dados de duas bases sugerem, com a prova de cada parte. Nada é gravado aqui.

As contagens são de `engine.cruzamento` e `engine.valores_da_regra`. O cancelamento e o estorno,
que os dados sozinhos não dizem, saem do título da coluna.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from itertools import product
from typing import Any

import duckdb

from ..domain.nomes_de_coluna import Coluna, dobrar
from ..domain.periodo import normalizar_periodo
from ..engine.cruzamento import descartadas, escolher_principal, ligacoes, protecoes
from ..engine.data_store import DuckDBStore
from ..engine.notas_da_chave import Lado, Par, contar, perdidas
from ..engine.pipeline import coluna_de_referencia, documento_sql
from ..engine.sql_chaves import parte_sql
from ..engine.sql_valores import usa_ponto_milhar
from ..engine.valores_da_regra import OpcaoDeValor, Valores, numeros, valores
from ..metadata.store import MetadataStore
from .colunas_valor import parecem_dinheiro
from .configs import ConfigsService
from .keys import KeysService
from .nomes_de_coluna import da_planilha
from .titulos import sem_titulo, titulos

_CANCELADA = ("s", "sim")
_VALORES_DE_CANCELAMENTO = (2, 3)


class SemProposta(ValueError):
    """Não há regra a propor. A mensagem vai para a tela."""


@dataclass(frozen=True)
class Escolhidas:
    """A base de cada lado em que procurar."""

    a: int
    b: int
    aviso: str | None  # quando a pessoa pode esperar outras


@dataclass(frozen=True)
class _Base:
    resumo: dict[str, Any]  # id, nome, periodo e leituras
    planilha: list[Coluna]
    titulos: dict[str, str]
    lado: Lado

    def titulo(self, coluna: str) -> str:
        return self.titulos.get(coluna) or sem_titulo(coluna)

    def com_no_titulo(self, trecho: str) -> list[str]:
        """As colunas com esse trecho no título, menos as de dinheiro."""
        return [c.nome for c in self.planilha
                if trecho in dobrar(c.titulo) and c.nome not in self.lado.dinheiro]


class SugestaoDeRegra:
    def __init__(
        self, store: MetadataStore, data: DuckDBStore, keys: KeysService, configs: ConfigsService
    ) -> None:
        self._store = store
        self._data = data
        self._keys = keys
        self._configs = configs

    def escolher_bases(self, a: Sequence[int], b: Sequence[int]) -> Escolhidas:
        """Das marcadas em cada lado, as do período mais novo que os dois têm.

        Sem período em comum, ou com mais de uma dele, a importada por último.
        """
        lados = self._periodos(a), self._periodos(b)
        if not all(lados):
            raise SemProposta("Escolha uma base já lida de cada lado.")
        comuns = {p for p in lados[0].values() if p} & set(lados[1].values())
        if not comuns:
            return Escolhidas(max(lados[0]), max(lados[1]),
                              "As bases podem ser de meses diferentes.")
        periodo = max(p for p in comuns if p)
        de_a, de_b = (max(i for i, p in lado.items() if p == periodo) for lado in lados)
        ano, mes = periodo.split("-")
        return Escolhidas(de_a, de_b, f"A busca usou as bases de {mes}/{ano}."
                          if max(map(len, lados)) > 1 else None)

    def _periodos(self, ids: Sequence[int]) -> dict[int, str | None]:
        """{base: período}, só das que já foram lidas."""
        return {int(r["id"]): normalizar_periodo(r["periodo"]) for r in self._store.query_all(
            f"SELECT id, periodo FROM bases WHERE id IN ({', '.join('?' * len(ids))}) "
            "AND tabela_sqlite IS NOT NULL", tuple(ids))}

    def montar(
        self, con: duckdb.DuckDBPyConnection, a: int, b: int, *,
        chave: Sequence[Par] | None = None, valor: Par | None = None, aviso: str | None = None,
        andamento: Callable[[str], None] = lambda _: None,
    ) -> dict[str, Any]:
        """A proposta para as bases `a` e `b`, pronta para virar JSON.

        Com `chave`, a principal antes, não procura outra: só refaz as contas. `valor` é a que a
        pessoa escolheu, e vem sempre entre as opções. `aviso` é o de `escolher_bases`.
        """
        if chave is None:
            andamento("Procurando a ligação entre as bases")
        base_a, base_b = self._base(con, a), self._base(con, b)
        la, lb = base_a.lado, base_b.lado
        _exigir_colunas(la, lb, chave, valor)
        if chave is None:
            fora_a, fora_b = descartadas(con, la), descartadas(con, lb)
            achadas = ligacoes(con, la, lb, fora_a=fora_a, fora_b=fora_b)
            if not achadas:
                raise SemProposta("Nenhuma coluna liga estas duas bases. Crie a regra à mão.")
            with numeros(con, la, lb, valor) as lidos:
                principal, achados = escolher_principal(con, la, lb, achadas, lidos, valor)
                andamento("Conferindo período e divisão")
                chave = [principal, *protecoes(con, la, lb, principal, fora_a=fora_a,
                                               fora_b=fora_b, lidos=lidos, da_principal=achados)]
                andamento("Comparando os valores")
                if len(chave) > 1:
                    achados = valores(con, la, lb, chave, valor, lidos=lidos)
        else:
            andamento("Comparando os valores")
            achados = valores(con, la, lb, chave, valor)
        contagem = contar(con, la, lb, chave)
        return {
            "bases": {"a": base_a.resumo, "b": base_b.resumo},
            "aviso": aviso,
            "nome": f"{base_a.resumo['nome']} × {base_b.resumo['nome']}",
            "chave": [{"a": x, "b": y, "tituloA": base_a.titulo(x), "tituloB": base_b.titulo(y),
                       "principal": i == 0} for i, (x, y) in enumerate(chave)],
            "contagem": {
                "notasA": contagem.notas_a, "emComum": contagem.em_comum,
                "linhasA": contagem.linhas_a, "linhasB": contagem.linhas_b,
                "perdidas": perdidas(con, la, lb, chave) if len(chave) > 1 else 0},
            "valor": {"clara": achados.clara,
                      "opcoes": [_opcao(base_a, base_b, x) for x in achados.opcoes]},
            "cancelamento": _cancelamento(con, base_b),
            "estorno": _estorno(con, base_a, achados),
        }

    def _base(self, con: duckdb.DuckDBPyConnection, base_id: int) -> _Base:
        with self._store.tx():  # a tabela, as colunas e `leituras` da mesma leitura do arquivo
            base = self._store.query_one("SELECT * FROM bases WHERE id=?", (base_id,))
            linhas = self._store.query_all(
                "SELECT * FROM base_columns WHERE base_id=? ORDER BY col_index", (base_id,))
            dos_titulos = titulos(self._store, base_id)
        if base is None or not base["tabela_sqlite"]:
            raise SemProposta("Uma das bases foi excluída ou ainda não foi lida.")
        tabela, planilha = str(base["tabela_sqlite"]), da_planilha(linhas)
        colunas = tuple(c.nome for c in planilha)
        monetarias = {str(r["sqlite_name"]) for r in linhas if r["is_monetary"]} & set(colunas)
        dinheiro = monetarias.union(parecem_dinheiro(
            con, tabela, [c for c in colunas if c not in monetarias]))
        return _Base(
            {"id": base_id, "nome": base["nome"] or f"Base {base_id}", "periodo": base["periodo"],
             "leituras": base["leituras"]},
            planilha, dos_titulos,
            Lado(tabela, colunas, frozenset(dinheiro), frozenset(monetarias),
                 frozenset(c for c in dinheiro if usa_ponto_milhar(con, tabela, c)),
                 {c.nome: c.titulo for c in planilha}))


def _exigir_colunas(a: Lado, b: Lado, chave: Sequence[Par] | None, valor: Par | None) -> None:
    """As que a pessoa escolheu vão para o SQL: só passam as da planilha."""
    if chave is not None and not chave:
        raise SemProposta("Escolha ao menos uma coluna para a chave.")
    if any(x not in a.colunas or y not in b.colunas
           for x, y in [*(chave or ()), *([valor] if valor else ())]):
        raise SemProposta("Uma das colunas escolhidas não está mais na base. Procure de novo.")


def _opcao(a: _Base, b: _Base, x: OpcaoDeValor) -> dict[str, Any]:
    return {"a": x.a, "b": x.b, "tituloA": a.titulo(x.a), "tituloB": b.titulo(x.b),
            "iguaisA": [a.titulo(c) for c in x.iguais_a],
            "iguaisB": [b.titulo(c) for c in x.iguais_b],
            "batem": x.batem, "trocado": x.trocado, "inverter": x.trocado > x.batem}


def _cancelamento(con: duckdb.DuckDBPyConnection, b: _Base) -> dict[str, Any] | None:
    """A primeira coluna com "canc" no título e 2 ou 3 valores, contados como na etapa."""
    for coluna in b.com_no_titulo("canc"):
        achados = con.execute(
            f"SELECT trim(arg_max(v, n)), sum(n) FROM (SELECT v, {parte_sql('v')} AS parte, n FROM "
            f'(SELECT "{coluna}" AS v, count(*) AS n FROM "{b.lado.tabela}" GROUP BY 1)) '
            "WHERE parte IS NOT NULL GROUP BY parte ORDER BY 2 DESC, 1 "
            f"LIMIT {max(_VALORES_DE_CANCELAMENTO) + 1}").fetchall()
        # Na regra, a vírgula separa valores: um que a contém não seria achado.
        if len(achados) not in _VALORES_DE_CANCELAMENTO or any("," in v for v, _ in achados):
            continue
        canceladas = [v for v, _ in achados if dobrar(v) in _CANCELADA]
        return {"coluna": coluna, "titulo": b.titulo(coluna),
                "valores": [{"valor": v, "linhas": int(n)} for v, n in achados],
                "cancelado": canceladas[0] if len(canceladas) == 1 else None}
    return None


def _estorno(con: duckdb.DuckDBPyConnection, a: _Base, valor: Valores) -> dict[str, Any] | None:
    """As colunas de "estorno" e "doc" no título; havendo várias, as de mais documentos com par."""
    soma = valor.opcoes[0].a if valor.clara else next(
        (c for c in a.lado.colunas if c in a.lado.dinheiro), None)
    pares = [(e, d) for e, d in product(a.com_no_titulo("estorno"), a.com_no_titulo("doc"))
             if e != d]
    if soma is None or not pares:
        return None
    provas = {par: _citados(con, a.lado.tabela, *par) for par in pares}
    estorno_c, documento = max(pares, key=lambda par: provas[par][1])  # no empate, a primeira
    citados, com_par = provas[estorno_c, documento]
    return {"estornoC": estorno_c, "documento": documento, "soma": soma,
            "titulos": {"estornoC": a.titulo(estorno_c), "documento": a.titulo(documento),
                        "soma": a.titulo(soma)},
            "citados": citados, "comPar": com_par, "marcada": com_par > 0}


def _citados(
    con: duckdb.DuckDBPyConnection, tabela: str, estorno_c: str, documento: str
) -> tuple[int, int]:
    """Quantos documentos são citados, e quantos deles existem. Quem cita, a etapa decide."""
    ref, doc = coluna_de_referencia(con, tabela, estorno_c, documento)
    citados, com_par = con.execute(
        f"""WITH docs AS (SELECT DISTINCT {documento_sql(f'"{doc}"')} AS d FROM "{tabela}"), """
        f"""refs AS (SELECT DISTINCT {documento_sql(f'"{ref}"')} AS d FROM "{tabela}") """
        "SELECT count(refs.d), count(docs.d) FROM refs LEFT JOIN docs USING (d) "
        "WHERE refs.d IS NOT NULL").fetchone() or (0, 0)
    return int(citados), int(com_par)
