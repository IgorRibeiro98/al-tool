"""A regra que os dados de duas bases sugerem, com a prova de cada parte. Nada é gravado aqui.

As contagens são de `engine.cruzamento` e `engine.valores_da_regra`. O cancelamento e o estorno,
que os dados sozinhos não dizem, saem do título da coluna.
"""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from itertools import product
from typing import Any

import duckdb

from ..domain.estorno import ESTORNADO, marcar_estornos
from ..domain.nomes_de_coluna import Coluna, dobrar
from ..domain.periodo import normalizar_periodo, sem_o_periodo
from ..engine.cruzamento import descartadas, escolher_principal, ligacoes, protecoes
from ..engine.data_store import DuckDBStore
from ..engine.notas_da_chave import Lado, Par, contar, perdidas
from ..engine.pipeline import EstornoConfig, linhas_de_estorno
from ..engine.sql_chaves import parte_sql
from ..engine.sql_valores import usam_ponto_milhar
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
class _Cadastro:
    """O que os metadados dizem de uma base."""

    resumo: dict[str, Any]  # id, nome, periodo e leituras
    tabela: str
    planilha: list[Coluna]
    titulos: dict[str, str]
    monetarias: frozenset[str]  # também as que o app criou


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
        marcadas = self._marcadas(a), self._marcadas(b)
        lados = [{int(x["id"]): normalizar_periodo(x["periodo"]) for x in lado
                  if x["tabela_sqlite"]} for lado in marcadas]
        if not all(lados):
            raise SemProposta("Escolha uma base já lida de cada lado.")
        avisos = []
        if comuns := {p for p in lados[0].values() if p} & {p for p in lados[1].values() if p}:
            periodo = max(comuns)
            de_a, de_b = (max(i for i, p in lado.items() if p == periodo) for lado in lados)
            if max(map(len, marcadas)) > 1:
                ano, mes = periodo.split("-")
                avisos.append(f"A busca usou as bases de {mes}/{ano}.")
        else:
            de_a, de_b = map(max, lados)
            avisos.append("As bases podem ser de meses diferentes.")
        fora = [x for lado in marcadas for x in lado if not x["tabela_sqlite"]]
        if len(fora) == 1:
            nome = ", ".join(filter(None, [_nome(fora[0]), fora[0]["periodo"]]))
            avisos.append(f'A base "{nome}" ainda não foi lida e ficou de fora.')
        elif fora:
            avisos.append(f"{len(fora)} bases marcadas ainda não foram lidas e ficaram de fora.")
        return Escolhidas(de_a, de_b, " ".join(avisos) or None)

    def _marcadas(self, ids: Sequence[int]) -> list[sqlite3.Row]:
        return self._store.query_all(
            "SELECT id, nome, periodo, tabela_sqlite FROM bases "
            f"WHERE id IN ({', '.join('?' * len(ids))}) ORDER BY id", tuple(ids))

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
        with self._store.tx():  # tudo da mesma leitura dos arquivos, e antes da foto dos dados
            cadastros = self._cadastro(a), self._cadastro(b)
        _exigir_tabelas(con, [x.tabela for x in cadastros])
        base_a, base_b = (_ler_base(con, x) for x in cadastros)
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
            "nome": " × ".join(_nome_sem_o_mes(x.resumo) for x in (base_a, base_b)),
            "chave": [{"a": x, "b": y, "tituloA": base_a.titulo(x), "tituloB": base_b.titulo(y),
                       "principal": i == 0} for i, (x, y) in enumerate(chave)],
            "contagem": {
                "notasA": contagem.notas_a, "emComum": contagem.em_comum,
                "linhasA": contagem.linhas_a, "linhasB": contagem.linhas_b,
                "perdidas": perdidas(con, la, lb, chave) if len(chave) > 1 else 0},
            "valor": {"clara": achados.clara,
                      "opcoes": [_opcao(base_a, base_b, x) for x in achados.opcoes]},
            "cancelamento": _cancelamento(con, base_b),
            "estorno": _estorno(con, base_a, achados, valor),
        }

    def _cadastro(self, base_id: int) -> _Cadastro:
        base = self._store.query_one("SELECT * FROM bases WHERE id=?", (base_id,))
        if base is None or not base["tabela_sqlite"]:
            raise SemProposta("Uma das bases foi excluída ou ainda não foi lida.")
        linhas = self._store.query_all(
            "SELECT * FROM base_columns WHERE base_id=? ORDER BY col_index", (base_id,))
        return _Cadastro(
            {"id": base_id, "nome": _nome(base), "periodo": base["periodo"],
             "leituras": base["leituras"]},
            str(base["tabela_sqlite"]), da_planilha(linhas), titulos(self._store, base_id),
            frozenset(str(r["sqlite_name"]) for r in linhas if r["is_monetary"]))


def _nome(base: sqlite3.Row) -> str:
    return str(base["nome"] or f"Base {base['id']}")


def _nome_sem_o_mes(resumo: Mapping[str, Any]) -> str:
    """A regra serve aos outros meses: "Razão_01/2030" → "Razão"."""
    nome = str(resumo["nome"])
    sem = sem_o_periodo(nome, resumo["periodo"])
    if sem == nome or not dobrar(sem):
        return nome
    # O que ficou em volta do período: "( )", "_ _" e os separadores das pontas.
    sem = re.sub(r"\(\s*\)|\[\s*\]|[-_./]\s+[-_./](?=\s|\w|$)", " ", sem)
    return re.sub(r"\s+", " ", sem).strip(" -_./,")


def _exigir_tabelas(con: duckdb.DuckDBPyConnection, tabelas: Sequence[str]) -> None:
    """A primeira consulta: daqui em diante, outra leitura do arquivo não muda o que se vê."""
    try:
        for tabela in tabelas:
            con.execute(f'SELECT 1 FROM "{tabela}" LIMIT 1').fetchall()
    except duckdb.CatalogException:
        raise SemProposta("Uma das bases mudou durante a busca. Procure de novo.") from None


def _ler_base(con: duckdb.DuckDBPyConnection, x: _Cadastro) -> _Base:
    colunas = tuple(c.nome for c in x.planilha)
    monetarias = x.monetarias & set(colunas)
    dinheiro = monetarias.union(parecem_dinheiro(
        con, x.tabela, [c for c in colunas if c not in monetarias]))
    return _Base(x.resumo, x.planilha, x.titulos, Lado(
        x.tabela, colunas, dinheiro, monetarias,
        frozenset(usam_ponto_milhar(con, x.tabela, [c for c in colunas if c in dinheiro])),
        {c.nome: c.titulo for c in x.planilha}))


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


def _estorno(
    con: duckdb.DuckDBPyConnection, a: _Base, achados: Valores, valor: Par | None
) -> dict[str, Any] | None:
    """As colunas de "estorno" e "doc" no título; havendo várias, as de mais documentos com par."""
    if valor:
        soma: str | None = valor[0]
    elif achados.opcoes:  # a clara, ou a que mais bate
        soma = achados.opcoes[0].a
    else:
        soma = next((c for c in a.lado.colunas if c in a.lado.dinheiro), None)
    pares = [(e, d) for e, d in product(a.com_no_titulo("estorno"), a.com_no_titulo("doc"))
             if e != d]
    if soma is None or not pares:
        return None
    provas = {par: _citados(con, a.lado.tabela, EstornoConfig(*par, soma)) for par in pares}
    estorno_c, documento = max(pares, key=lambda par: provas[par][1])  # no empate, a primeira
    citados, com_par = provas[estorno_c, documento]
    return {"estornoC": estorno_c, "documento": documento, "soma": soma,
            "titulos": {"estornoC": a.titulo(estorno_c), "documento": a.titulo(documento),
                        "soma": a.titulo(soma)},
            "citados": citados, "comPar": com_par, "marcada": com_par > 0}


def _citados(
    con: duckdb.DuckDBPyConnection, tabela: str, cfg: EstornoConfig
) -> tuple[int, int]:
    """Quantos documentos são citados, e quantos deles a etapa anularia com a linha que os cita.

    A linha de valor zero não prova nada: ela se anula com qualquer outra assim.
    """
    linhas = linhas_de_estorno(con, cfg, tabela)
    marcas = marcar_estornos(linhas)
    anuladas = [x for x in linhas if x.centavos and marcas.get(x.id) == ESTORNADO]
    citados = {x.estorno_com for x in linhas if x.estorno_com}
    return len(citados), len({x.estorno_com for x in anuladas} & {x.documento for x in anuladas}
                             & citados)
