"""A regra que os dados de duas bases sugerem, com a prova de cada parte, e o salvar dela.

Procurar não grava nada. `salvar` cria tudo o que a regra precisa, ou nada.

As contagens são de `engine.cruzamento` e `engine.valores_da_regra`. O cancelamento e o estorno,
que os dados sozinhos não provam, saem do título da coluna e do que ela tem escrito.
"""

from __future__ import annotations

import json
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
from ..engine.cruzamento import descartadas, escolher_principal, ligacoes, protecoes, tem_o_valor
from ..engine.data_store import DuckDBStore
from ..engine.notas_da_chave import Lado, Par, contar, perdidas
from ..engine.pipeline import EstornoConfig, documentos_citados, indicador_sql, linhas_de_estorno
from ..engine.sql_chaves import parte_sql
from ..engine.sql_valores import usam_ponto_milhar
from ..engine.valores_da_regra import OpcaoDeValor, Valores, numeros, valores
from ..metadata.store import MetadataStore
from .colunas_valor import parecem_dinheiro
from .configs import ConfigsService
from .jobs import sendo_lida
from .keys import KeysService
from .nomes_de_coluna import colunas_da_planilha, da_planilha
from .titulos import sem_titulo, titulos

_CANCELADA = re.compile(r"s|sim|(nfe?|nota|notafiscal)?cancelad[ao]")  # já dobrado
_VALORES_DE_CANCELAMENTO = 3  # no máximo, na coluna reconhecida pelo título
_VALORES_DE_SITUACAO = 10  # na que diz "Cancelada"; mais que isso é texto livre
_DIFERENCA_ACEITA = 1.0
_TIPOS = {"a": "CONTABIL", "b": "FISCAL"}


class SemProposta(ValueError):
    """Não há regra a propor. A mensagem vai para a tela."""

    codigo: str | None = None  # para a tela reconhecer, sem depender da frase


class ColunaSumiu(SemProposta):
    """Uma coluna escolhida pela pessoa não está na base. A mensagem vai para a tela."""

    codigo = "COLUNA_SUMIU"

    def __init__(self) -> None:
        super().__init__(
            "Uma das colunas escolhidas não está mais na base. Procure de novo.")


class BaseMudou(ValueError):
    """Uma base não é mais a da busca. A mensagem vai para a tela."""

    def __init__(self) -> None:
        super().__init__("Uma das bases mudou depois da busca. Procure de novo.")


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
        na_chave = False  # a que o app propõe nunca contém o valor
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
            na_chave = any(tem_o_valor(con, lado, [par[i] for par in chave], valor and valor[i])
                           for i, lado in enumerate((la, lb)))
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
            # Com o valor na chave, só se comparam as notas em que ele já é o mesmo.
            "valor": {"clara": achados.clara and not na_chave, "naChave": na_chave,
                      "opcoes": [_opcao(base_a, base_b, x) for x in achados.opcoes]},
            "cancelamento": _cancelamento(con, base_b),
            "estorno": _estorno(con, base_a, achados, valor),
        }

    def salvar(self, corpo: Mapping[str, Any]) -> dict[str, int | None]:
        """Cria as chaves, o par, a regra e as etapas que vieram, tudo ou nada.

        `corpo`: {nome, bases: {a, b: {id, leituras}}, chave: [(a, b)], valor: {a, b, inverter},
        estorno?: {estornoC, documento, soma}, cancelamento?: {coluna, cancelado}}, com os tipos
        já conferidos por quem chama. ValueError se não serve; `BaseMudou` se uma base não é mais
        a da busca.
        """
        nome = corpo["nome"].strip()
        chave, valor = corpo["chave"], corpo["valor"]
        estorno, cancelamento = corpo.get("estorno"), corpo.get("cancelamento")
        if not nome:
            raise ValueError("Dê um nome à regra.")
        if not chave:
            raise ValueError("Escolha ao menos uma coluna para a chave.")
        colunas = {"a": [a for a, _ in chave], "b": [b for _, b in chave]}
        if any(len(set(x)) < len(x) for x in colunas.values()):
            raise ValueError("A chave usa a mesma coluna duas vezes.")
        nao_cancelado = ""
        if cancelamento:  # antes da transação: ler os dados demora
            nao_cancelado = self._nao_cancelado(corpo["bases"], cancelamento)

        with self._store.tx():  # conferir e gravar sem ninguém no meio
            bases = self._conferir_bases(corpo["bases"])
            usadas = {
                "a": [*colunas["a"], valor["a"], *(
                    [estorno["estornoC"], estorno["documento"], estorno["soma"]]
                    if estorno else [])],
                "b": [*colunas["b"], valor["b"],
                      *([cancelamento["coluna"]] if cancelamento else [])]}
            for lado, base in bases.items():
                _exigir_na_planilha(self._store, base["id"], usadas[lado])
            a, b = bases["a"]["id"], bases["b"]["id"]
            regra = self._configs.create_conciliacao_from_body({
                "nome": nome, "base_contabil_id": a, "base_fiscal_id": b,
                "keys": [{"keys_pair_id": self._par(bases, colunas), "ordem": 1}],
                "coluna_conciliacao_contabil": valor["a"],
                "coluna_conciliacao_fiscal": valor["b"],
                "inverter_sinal_fiscal": valor["inverter"],
                "limite_diferenca_imaterial": _DIFERENCA_ACEITA})
            criadas: dict[str, int | None] = {
                "conciliacao": regra["id"], "estorno": None, "cancelamento": None}
            if estorno:
                criadas["estorno"] = self._configs.create_estorno(
                    nome=nome, base_id=a, coluna_a=estorno["estornoC"],
                    coluna_b=estorno["documento"], coluna_soma=estorno["soma"])["id"]
            if cancelamento:
                criadas["cancelamento"] = self._configs.create_cancelamento(
                    nome=nome, base_id=b, coluna_indicador=cancelamento["coluna"],
                    valor_cancelado=cancelamento["cancelado"],
                    valor_nao_cancelado=nao_cancelado)["id"]
        return criadas

    def _conferir_bases(
        self, mostradas: Mapping[str, Mapping[str, int]]
    ) -> dict[str, sqlite3.Row]:
        """As bases como estão agora, se ainda são as da busca."""
        bases = {}
        for lado in _TIPOS:
            antes = mostradas[lado]
            base = self._store.query_one("SELECT * FROM bases WHERE id=?", (antes["id"],))
            if (base is None or not base["tabela_sqlite"] or base["leituras"] != antes["leituras"]
                    or sendo_lida(self._store, antes["id"])):
                raise BaseMudou()
            bases[lado] = base
        return bases

    def _nao_cancelado(
        self, mostradas: Mapping[str, Mapping[str, int]], cancelamento: Mapping[str, str]
    ) -> str:
        """O valor mais comum da coluna fora o de cancelada, contado como na etapa."""
        coluna = cancelamento["coluna"]
        with self._store.tx():
            base = self._conferir_bases(mostradas)["b"]
            _exigir_na_planilha(self._store, base["id"], [coluna])
        canceladas, parametros = indicador_sql("v", cancelamento["cancelado"])
        if not parametros:
            raise ValueError("Diga o valor que indica a nota cancelada.")
        try:
            with self._data.ler() as con:
                achado = con.execute(
                    f"SELECT trim(arg_max(v, n)) FROM (SELECT v, {parte_sql('v')} AS parte, n "
                    f'FROM (SELECT "{coluna}" AS v, count(*) AS n FROM "{base["tabela_sqlite"]}" '
                    f"GROUP BY 1)) WHERE parte IS NOT NULL AND NOT {canceladas} "
                    "GROUP BY parte ORDER BY sum(n) DESC, 1 LIMIT 1", parametros).fetchone()
        except (duckdb.CatalogException, duckdb.BinderException):
            raise BaseMudou() from None  # lida de novo desde a conferência acima
        if achado is None:
            raise ValueError("A coluna do cancelamento só tem o valor de cancelada.")
        return str(achado[0])

    def _par(self, bases: Mapping[str, sqlite3.Row], colunas: Mapping[str, list[str]]) -> int:
        """O par das chaves com essas colunas; o que já existe, ou um novo."""
        iguais = {lado: self._chaves_iguais(tipo, bases[lado]["subtype"], colunas[lado])
                  for lado, tipo in _TIPOS.items()}
        for par in self._store.query_all("SELECT * FROM keys_pairs ORDER BY id"):
            if par["contabil_key_id"] in iguais["a"] and par["fiscal_key_id"] in iguais["b"]:
                return int(par["id"])
        nomes, chaves = {}, {}
        for lado, tipo in _TIPOS.items():
            de = titulos(self._store, bases[lado]["id"])
            nomes[lado] = " + ".join(de.get(c) or sem_titulo(c) for c in colunas[lado])
            chaves[lado] = iguais[lado][0] if iguais[lado] else self._keys.create_key(
                nome=nomes[lado], base_tipo=tipo, base_subtipo=bases[lado]["subtype"] or None,
                columns=colunas[lado])["id"]
        return int(self._keys.create_pair(
            nome=nomes["a"], contabil_key_id=chaves["a"], fiscal_key_id=chaves["b"])["id"])

    def _chaves_iguais(self, tipo: str, subtipo: str | None, colunas: list[str]) -> list[int]:
        """As desse tipo e subtipo com essas colunas, nessa ordem; a mais antiga antes."""
        return [int(r["id"]) for r in self._store.query_all(
            "SELECT id, columns FROM keys_definitions WHERE upper(base_tipo)=? "
            "AND coalesce(base_subtipo, '')=? ORDER BY id", (tipo, subtipo or ""))
            if json.loads(r["columns"] or "[]") == colunas]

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


def _exigir_na_planilha(store: MetadataStore, base_id: int, usadas: Sequence[str]) -> None:
    if set(usadas) - {c.nome for c in colunas_da_planilha(store, base_id)}:
        raise ColunaSumiu()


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
        raise ColunaSumiu()


def _opcao(a: _Base, b: _Base, x: OpcaoDeValor) -> dict[str, Any]:
    return {"a": x.a, "b": x.b, "tituloA": a.titulo(x.a), "tituloB": b.titulo(x.b),
            "iguaisA": [a.titulo(c) for c in x.iguais_a],
            "iguaisB": [b.titulo(c) for c in x.iguais_b],
            "batem": x.batem, "trocado": x.trocado, "inverter": x.trocado > x.batem}


def _cancelamento(con: duckdb.DuckDBPyConnection, b: _Base) -> dict[str, Any] | None:
    """A coluna que indica a nota cancelada.

    Primeiro a de "canc" no título e valor conhecido de cancelada; depois a que tem "Cancelada"
    escrito, com qualquer título; depois a de "anulad" no título. Sem nenhuma, a primeira de "canc"
    no título, para a pessoa dizer o valor.
    """
    pelo_titulo = [x for c in b.com_no_titulo("canc")
                   if (x := _indicador(con, b, c, _VALORES_DE_CANCELAMENTO))]
    for x in pelo_titulo:
        if x["cancelado"]:
            return x
    for coluna in _com_cancelada_escrito(con, b):
        if (x := _indicador(con, b, coluna, _VALORES_DE_SITUACAO)) and x["cancelado"]:
            return x
    for coluna in b.com_no_titulo("anulad"):
        if (x := _indicador(con, b, coluna, _VALORES_DE_CANCELAMENTO)) and x["cancelado"]:
            return x
    return pelo_titulo[0] if pelo_titulo else None


def _indicador(
    con: duckdb.DuckDBPyConnection, b: _Base, coluna: str, maximo: int
) -> dict[str, Any] | None:
    """A coluna com os valores dela, contados como na etapa; None se não tiver de 2 a `maximo`."""
    achados = con.execute(
        f"SELECT trim(arg_max(v, n)), sum(n) FROM (SELECT v, {parte_sql('v')} AS parte, n FROM "
        f'(SELECT "{coluna}" AS v, count(*) AS n FROM "{b.lado.tabela}" GROUP BY 1)) '
        f"WHERE parte IS NOT NULL GROUP BY parte ORDER BY 2 DESC, 1 LIMIT {maximo + 1}").fetchall()
    # Na regra, a vírgula separa valores: um que a contém não seria achado.
    if not 2 <= len(achados) <= maximo or any("," in v for v, _ in achados):
        return None
    canceladas = [v for v, _ in achados if _CANCELADA.fullmatch(dobrar(v))]
    return {"coluna": coluna, "titulo": b.titulo(coluna),
            "valores": [{"valor": v, "linhas": int(n)} for v, n in achados],
            "cancelado": canceladas[0] if len(canceladas) == 1 else None}


def _com_cancelada_escrito(con: duckdb.DuckDBPyConnection, b: _Base) -> list[str]:
    """As colunas com "cancelad" em alguma célula, na ordem da planilha. Lê a tabela uma vez só."""
    colunas = [c for c in b.lado.colunas if c not in b.lado.dinheiro]
    if not colunas:
        return []
    tem = con.execute("SELECT " + ", ".join(
        f"bool_or(contains(lower(CAST(\"{c}\" AS VARCHAR)), 'cancelad'))" for c in colunas
    ) + f' FROM "{b.lado.tabela}"').fetchone()
    return [c for c, x in zip(colunas, tem or (), strict=True) if x]


def _estorno(
    con: duckdb.DuckDBPyConnection, a: _Base, achados: Valores, valor: Par | None
) -> dict[str, Any] | None:
    """As colunas de "estorn" e "doc" no título; havendo várias, as de mais documentos com par.

    No empate, comum no mês sem estorno, ficam as que têm mais números distintos: o texto do
    cabeçalho, a data e o tipo do documento também têm "doc" no título.
    """
    if valor:
        soma: str | None = valor[0]
    elif achados.opcoes:  # a clara, ou a que mais bate
        soma = achados.opcoes[0].a
    else:
        soma = next((c for c in a.lado.colunas if c in a.lado.dinheiro), None)
    pares = [(e, d) for e, d in product(a.com_no_titulo("estorn"), a.com_no_titulo("doc"))
             if e != d]
    if soma is None or not pares:
        return None
    provas = {par: _citados(con, a.lado.tabela, EstornoConfig(*par, soma)) for par in pares}
    numeros_de = _numeros_distintos(con, a.lado.tabela, sorted({c for par in pares for c in par}))
    estorno_c, documento = max(pares, key=lambda par: (  # no empate de tudo, a primeira
        provas[par][1], numeros_de[par[1]], numeros_de[par[0]]))
    citados, com_par = provas[estorno_c, documento]
    return {"estornoC": estorno_c, "documento": documento, "soma": soma,
            "titulos": {"estornoC": a.titulo(estorno_c), "documento": a.titulo(documento),
                        "soma": a.titulo(soma)},
            "citados": citados, "comPar": com_par, "marcada": com_par > 0}


def _numeros_distintos(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: Sequence[str]
) -> dict[str, int]:
    """Quantos valores diferentes, só de algarismos, cada coluna tem."""
    partes = [parte_sql('"' + c + '"') for c in colunas]
    contas = con.execute("SELECT " + ", ".join(
        f"count(DISTINCT {x}) FILTER (regexp_full_match({x}, '[0-9]+'))" for x in partes
    ) + f' FROM "{tabela}"').fetchone()
    return dict(zip(colunas, contas or (), strict=True))


def _citados(
    con: duckdb.DuckDBPyConnection, tabela: str, cfg: EstornoConfig
) -> tuple[int, int]:
    """Quantos documentos são citados, e quantos deles a etapa anularia com a linha que os cita.

    A linha de valor zero não prova nada: ela se anula com qualquer outra assim.
    """
    quantos, algum_na_base = documentos_citados(con, cfg, tabela)
    if not algum_na_base:  # não há o que anular, e trazer as linhas demora
        return quantos, 0
    linhas = linhas_de_estorno(con, cfg, tabela)
    marcas = marcar_estornos(linhas)
    anuladas = [x for x in linhas if x.centavos and marcas.get(x.id) == ESTORNADO]
    return quantos, len({x.estorno_com for x in anuladas if x.estorno_com}
                        & {x.documento for x in anuladas})
