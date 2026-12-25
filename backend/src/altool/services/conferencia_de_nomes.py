"""O que as regras de uma conciliação usam nas bases do mês, quando os cabeçalhos mudam.

A regra guarda o nome interno de cada coluna. Aqui se lista quem usa cada uma, com que papel, e
quem é o dono dela (`services.nomes_de_coluna`): é com o dono que os outros nomes ficam. Com isso,
se diz o que mudou de nome em cada base, se guarda o que a pessoa confirmou e, ao conciliar, se
troca cada coluna da regra pela da base.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

import duckdb

from ..domain.chaves import colunas_na_b
from ..domain.nomes_de_coluna import (
    ESCOLHER, IGUAL, LEMBRADA, MAX_SUGESTOES, Achado, Coluna, achar, ordenar, sem_repetir)
from ..engine.data_store import DuckDBStore
from ..engine.db import colunas_da_tabela
from ..engine.pipeline import indicador_sql
from ..engine.sql_valores import usa_ponto_milhar, vazio_sql
from ..metadata.store import MetadataStore
from . import colunas_valor, fotografia, versoes
from .busca import como_na_tela_sql
from .nomes_de_coluna import Dono, colunas_da_planilha, lembrados, lembrar
from .titulos import titulo_unico

_log = logging.getLogger(__name__)

# Por lado: o campo da base na regra de conciliação.
_BASE_DA_REGRA = {"base_a": "base_contabil_id", "base_b": "base_fiscal_id"}
# Da coluna com mais de um papel, a tela mostra o primeiro destes.
_PAPEIS = ("valor", "soma", "cancelamento", "chave", "estorno")
_MAPEAMENTO = "mapeamento"  # fora de `usos`: não impede de conciliar, nem se confirma
# Os valores de exemplo de uma sugestão: até tantos, distintos, das primeiras linhas.
_EXEMPLOS = 3
_LINHAS_DE_EXEMPLO = 1000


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
    dinheiro: bool  # a marca da fonte na base da regra
    provada: bool  # derivada que está na lista da base da regra: `fonte` e `efeito` não são palpite
    da_planilha: bool  # a fonte com certeza veio da planilha: nenhuma criada pelo app a substitui


# {(base, fonte, operação): o nome que `criar_manual` deu}.
Criadas = Mapping[tuple[int, str, str], str]
_NoLado = tuple[str, int]  # ("base_a", 7): a mesma base pode estar nos dois lados


@dataclass(frozen=True)
class Traducao:
    """Os nomes das bases no lugar dos da regra.

    `nomes` é do lado. Que uma base o aceita, quem diz é ela, em `atendidas` e `prometidas`: outra
    pode ter uma coluna com esse nome que ninguém confirmou.
    """

    # {"base_a": {coluna da regra: nome na base}}, só o que muda.
    nomes: dict[str, dict[str, str]] = field(default_factory=dict)
    # O `nomes` da fotografia: as colunas cuja fonte mudou de nome, com os títulos da fonte.
    trocas: list[dict[str, str]] = field(default_factory=list)
    # {base: {nome previsto: (fonte, operação)}}: o que `preparar` pede a `criar_manual`.
    criar: dict[int, dict[str, tuple[str, str]]] = field(default_factory=dict)
    # {base: as que eram dinheiro na regra e, nela, podem não estar marcadas}.
    dinheiro: dict[int, set[str]] = field(default_factory=dict)
    impedimento: str | None = None
    # A coluna de valor da rodada em cada base; de uma derivada que falta, a fonte.
    valores: dict[_NoLado, str | None] = field(default_factory=dict)
    # As colunas da regra que cada base tem, e as que só terá depois de `preparar`.
    atendidas: dict[_NoLado, set[str]] = field(default_factory=dict)
    prometidas: dict[_NoLado, set[str]] = field(default_factory=dict)


@dataclass(frozen=True)
class _NaBase:
    """A coluna de uma base que fica no lugar de uma da regra."""

    nome: str
    existe: bool  # False: `nome` é o previsto
    fonte: Achado | None = None  # o da fonte, se a coluna não é *igual*
    criar: tuple[str, str] | None = None  # (fonte, operação), se é `criar_manual` que cria


@dataclass(frozen=True)
class _NaRegra:
    """Um uso antes de se olhar a base da regra."""

    coluna: str
    papel: str
    lugar: str | None
    regra: str
    dono: Dono
    base_id: int | None  # a base com que a regra foi criada


@dataclass(frozen=True)
class _Achados:
    """Numa base: as colunas da regra que ela tem, e o que se achou para as fontes das outras."""

    iguais: dict[str, Achado]  # por `Uso.coluna`
    fontes: dict[str, Achado]  # por `Uso.fonte`

    def de(self, u: Uso) -> Achado:
        return self.iguais.get(u.coluna) or self.fontes[u.fonte]


@dataclass(frozen=True)
class ASugerir:
    """As linhas a *escolher* de uma base, com o que os metadados dizem para sugerir depois."""

    base: dict[str, Any]
    leituras: int
    planilha: list[Coluna]
    linhas: list[tuple[dict[str, Any], tuple[str, ...]]]  # (linha da resposta, candidatas)
    cancelamento: str  # os valores de cancelada e de válida da regra, separados por vírgula


@dataclass(frozen=True)
class _Respostas:
    """O que a pessoa confirmou para uma base."""

    usos: list[Uso]
    achados: _Achados
    base: dict[str, Any]
    nomes: list[dict[str, Any]]  # o que `lembrar` recebe, um por coluna da regra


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
        listadas = self._listadas(x.base_id)  # vazio se a base da regra foi excluída
        valor = colunas_valor.atual(self._store, x.base_id) if x.base_id else None
        fonte, efeito = colunas_valor.origem(x.coluna, lado[-1], listadas, valor)
        if listadas:
            # Não a da derivada, que o app sempre marca: a fonte pode ser parte de uma chave.
            dinheiro = fonte in listadas and listadas[fonte]["is_monetary"]
        else:
            nomes = lembrados(self._store, [x.dono], lado[-1]).get(fonte, [])
            dinheiro = any(n.dinheiro for n in nomes)
        return Uso(
            coluna=x.coluna, fonte=fonte, efeito=efeito,
            titulo=titulos.get(fonte) or titulo_unico(self._store, fonte),
            papel=x.papel, lugar=x.lugar, regra=x.regra, dono=x.dono, dinheiro=bool(dinheiro),
            provada=efeito is not None and x.coluna in listadas,
            da_planilha=fonte in listadas and _veio_da_planilha(fonte, listadas[fonte]))

    def _listadas(self, base_id: int | None) -> dict[str, dict[str, Any]]:
        return {str(r["sqlite_name"]): dict(r) for r in self._store.query_all(
            "SELECT sqlite_name, excel_name, do_app, derivada, is_monetary FROM base_columns "
            "WHERE base_id=?", (base_id,))}

    # ------------------------------------------------------------- numa base
    def achados(self, job: Any, lado: str, base: dict[str, Any]) -> dict[str, Achado]:
        """{`Uso.coluna`: o que usar nesta base no lugar dela}.

        De uma derivada que a base não tem, o achado é o da fonte. `base` vem de `Fotografo.bases`.
        """
        usos = self.usos(job, lado)
        achados = _sem_disputa(usos, self._procurar(usos, lado, base))
        return {u.coluna: achados.de(u) for u in usos}

    def _procurar(self, usos: list[Uso], lado: str, base: dict[str, Any]) -> _Achados:
        """Cada coluna sozinha, sem olhar se duas da mesma chave caíram na mesma."""
        colunas = {u.coluna for u in usos}
        existem = {c["nome"] for c in base["colunas"]}
        if not colunas <= existem:
            # A tabela pode ter colunas fora da lista (ABS de uma escolha anterior).
            with self._data.ler() as con:
                existem |= colunas_da_tabela(con, base["tabela"])
        listadas = self._listadas(base["id"])
        certas = {u.fonte for u in usos if u.da_planilha}
        planilha: list[Coluna] | None = None
        fontes: dict[str, Achado] = {}

        def da_fonte(u: Uso) -> Achado:
            nonlocal planilha
            if u.fonte not in fontes:
                if planilha is None:
                    planilha = colunas_da_planilha(self._store, base["id"])
                achado = achar(u.fonte, u.titulo, planilha, lembrados(
                    self._store, _donos(usos, u.fonte), lado[-1]).get(u.fonte, []))
                # A que uma atribuição trouxe não é da planilha, mas a base a tem.
                tem = u.fonte in listadas and achado.situacao != LEMBRADA and not (
                    u.fonte in certas and _e_do_app(u.fonte, listadas))
                fontes[u.fonte] = Achado(IGUAL, u.fonte) if tem else achado
            return fontes[u.fonte]

        valor = colunas_valor.atual(self._store, base["id"])
        outras = {u.coluna for u in usos if u.coluna in existem and (
            u.coluna in certas and _e_do_app(u.coluna, listadas)
            or _e_de_outra(u, lado, listadas, valor, da_fonte))}
        iguais = {c: Achado(IGUAL, c) for c in (colunas & existem) - outras}
        return _Achados(iguais, {u.fonte: da_fonte(u) for u in usos if u.coluna not in iguais})

    # --------------------------------------------------------------- na tela
    def conferir(
        self, job: Any, bases: dict[str, list[dict[str, Any]]]
    ) -> tuple[dict[str, Any], list[ASugerir]]:
        """Por base, as colunas que não são *iguais*; por lado, por que as bases não se juntam.

        As sugestões saem vazias: quem as preenche é `sugerir`, com o segundo item.
        """
        a_sugerir: list[ASugerir] = []
        saida: list[dict[str, Any]] = []
        impedimentos: list[dict[str, str]] = []
        for lado, do_lado in bases.items():
            usos = self.usos(job, lado) if do_lado else []
            achados = [_sem_disputa(usos, self._procurar(usos, lado, b)) for b in do_lado]
            for base, achado in zip(do_lado, achados):
                if colunas := _mudaram(usos, achado, base):
                    saida.append({"lado": lado[-1], "baseId": base["id"],
                                  "base": fotografia.rotulo_da_base(base), "colunas": colunas})
                    linhas = [(x, achado.fontes[x["coluna"]].candidatas)
                              for x in colunas if x["situacao"] == ESCOLHER]
                    if linhas:
                        a_sugerir.append(self._a_sugerir(job, base, linhas))
            if mensagem := _impedimento(usos, do_lado, achados):
                impedimentos.append({"lado": lado[-1], "mensagem": mensagem})
        return {"bases": saida, "impedimentos": impedimentos}, a_sugerir

    def _a_sugerir(
        self, job: Any, base: dict[str, Any],
        linhas: list[tuple[dict[str, Any], tuple[str, ...]]],
    ) -> ASugerir:
        regra = self._fotos.regra_da_etapa(job, fotografia.CANCELAMENTO) or {}
        valores = (regra.get("valor_cancelado"), regra.get("valor_nao_cancelado"))
        return ASugerir(
            base, self._leituras(base["id"]) or 0,
            colunas_da_planilha(self._store, base["id"]), linhas,
            ",".join(str(v) for v in valores if v))

    def _leituras(self, base_id: int) -> int | None:
        row = self._store.query_one("SELECT leituras FROM bases WHERE id=?", (base_id,))
        return int(row["leituras"]) if row else None

    def sugerir(self, a_sugerir: list[ASugerir]) -> None:
        """Põe nas linhas de `conferir` as sugestões, com os valores de exemplo.

        Ler os valores demora nas bases grandes: chame fora da transação dos metadados. Da base que
        foi excluída ou lida de novo nesse meio tempo, as linhas ficam sem sugestão; de outro erro
        de consulta também, e ele é registrado.
        """
        if not a_sugerir:
            return
        with self._data.ler() as con:
            for s in a_sugerir:
                try:
                    sugestoes = _sugestoes(con, s)
                except duckdb.OutOfMemoryException:
                    raise  # a API tem a resposta própria para ela
                except duckdb.Error:
                    # O erro pode ter invalidado a transação: as outras bases precisam de outra.
                    con.execute("ROLLBACK")
                    con.execute("BEGIN TRANSACTION READ ONLY")
                    existe = con.execute(
                        "SELECT 1 FROM information_schema.tables WHERE table_name=?",
                        [s.base["tabela"]]).fetchone()
                    if (existe and self._leituras(s.base["id"]) == s.leituras):
                        _log.exception("Sugestões não lidas da base %s", s.base["id"])
                    continue
                if self._leituras(s.base["id"]) == s.leituras:
                    for (linha, _), lista in zip(s.linhas, sugestoes):
                        linha["sugestoes"] = lista

    def confirmar(
        self, job: Any, bases: dict[str, list[dict[str, Any]]],
        confirmadas: Sequence[Mapping[str, Any]],
    ) -> None:
        """Guarda cada `{baseId, coluna, usar}`; `coluna` é a que `conferir` mostrou.

        ValueError, com a frase para a pessoa, se alguma não serve; aí, nada é gravado.
        """
        por_base: dict[Any, dict[Any, list[Any]]] = {}  # {base: {coluna: as escolhidas}}
        for c in confirmadas:
            escolhidas = por_base.setdefault(c.get("baseId"), {}).setdefault(c.get("coluna"), [])
            if c.get("usar") not in escolhidas:
                escolhidas.append(c.get("usar"))
        do_pedido = {b["id"]: (lado, b) for lado, do_lado in bases.items() for b in do_lado}
        with self._store.tx() as tx:
            por_layout: dict[tuple[str, tuple[str, ...]], list[_Respostas]] = {}
            for base_id, certas in por_base.items():
                if base_id not in do_pedido:
                    raise ValueError(
                        "Uma das bases não está nesta conciliação ou ainda não foi lida.")
                lado, base = do_pedido[base_id]
                layout = tuple(c.titulo for c in colunas_da_planilha(self._store, base_id))
                por_layout.setdefault((lado, layout), []).append(
                    self._conferidas(job, lado, base, certas))
            for iguais in por_layout.values():
                _recusar_contradicao(iguais)
            for respostas in (r for iguais in por_layout.values() for r in iguais):
                for nome in respostas.nomes:
                    lembrar(tx, **nome)

    def _conferidas(
        self, job: Any, lado: str, base: dict[str, Any], certas: Mapping[Any, list[Any]]
    ) -> _Respostas:
        """As respostas de uma base, se cada uma serve nela sozinha. `certas`: {coluna: usar}."""
        usos = self.usos(job, lado)
        achados = self._procurar(usos, lado, base)
        rotulo = fotografia.rotulo_da_base(base)
        planilha = colunas_da_planilha(self._store, base["id"])
        por_nome = {c.nome: c for c in planilha}
        nomes = []
        for fonte, escolhidas in certas.items():
            da_fonte = [u for u in usos if u.fonte == fonte]
            if not da_fonte:
                raise ValueError(f'As regras escolhidas não usam a coluna "{fonte}".')
            titulo = _numa_linha(da_fonte[0].titulo)
            if all(achados.de(u).situacao == IGUAL for u in da_fonte):
                # O nome da regra vale antes de qualquer outro: a escolha não teria efeito.
                raise ValueError(f'A base "{rotulo}" já tem a coluna "{titulo}".')
            if any(usar not in por_nome for usar in escolhidas):
                raise ValueError(
                    f'A base "{rotulo}" não tem a coluna escolhida para "{titulo}".')
            if len(escolhidas) > 1:
                raise ValueError(f'Foram escolhidas duas colunas para "{titulo}" na mesma base: '
                                 f"{_entre_aspas(base, escolhidas[:2])}.")
            [usar] = escolhidas
            nomes.append({
                "donos": _donos(usos, fonte), "lado": lado[-1], "coluna": fonte,
                "titulos": [c.titulo for c in planilha], "titulo": por_nome[usar].titulo,
                "nome": usar, "dinheiro": any(u.dinheiro for u in da_fonte), "visto_em": rotulo})
        return _Respostas(usos, achados, base, nomes)

    # ------------------------------------------------------------ ao conciliar
    def traduzir(
        self, job: Any, bases: dict[str, list[dict[str, Any]]], criadas: Criadas = {}
    ) -> Traducao:
        """O nome, nas bases, de cada coluna da regra: só as *iguais* e as *lembradas* têm um.

        O nome de uma derivada que falta é previsto. Depois de `preparar`, traduza de novo, com as
        `criadas` e as bases relidas: aí, o que sobrar em `prometidas` falta.
        """
        t = Traducao()
        impedimentos = [mensagem for lado, do_lado in bases.items()
                        for mensagem in self._traduzir_lado(job, lado, do_lado, criadas, t)]
        return replace(t, impedimento=next(iter(impedimentos), None))

    def _traduzir_lado(
        self, job: Any, lado: str, bases: list[dict[str, Any]], criadas: Criadas, t: Traducao
    ) -> list[str]:
        """Preenche `t` com as deste lado. Devolve por que as bases não se juntam."""
        nomes = t.nomes.setdefault(lado, {})
        if not bases:
            return []
        usos = self.usos(job, lado)
        achados = [_sem_disputa(usos, self._procurar(usos, lado, b)) for b in bases]
        mensagem = _impedimento(usos, bases, achados)
        impedimentos = [mensagem] if mensagem else []

        # Cada base responde só por si.
        respostas: list[dict[str, _NaBase]] = []
        for base, achado in zip(bases, achados):
            onde = (lado, base["id"])
            t.valores[onde] = _valor_na_base(job, usos, achado)
            resposta = self._respostas(usos, lado, base, achado, t.valores[onde], criadas)
            respostas.append(resposta)
            t.atendidas[onde] = {c for c, n in resposta.items() if n.existe}
            t.prometidas[onde] = {c for c, n in resposta.items() if not n.existe}
            for n in resposta.values():
                if n.criar:
                    t.criar.setdefault(base["id"], {})[n.nome] = n.criar
            for u in usos:
                na_base = resposta.get(u.coluna)
                fonte = na_base and na_base.fonte
                # Da derivada que virou a própria fonte, a marca não veio junto.
                if na_base and fonte and fonte.usar and self._era_dinheiro(usos, u, lado) and (
                        fonte.situacao == LEMBRADA or na_base.nome == fonte.usar):
                    t.dinheiro.setdefault(base["id"], set()).add(fonte.usar)

        # O nome do lado, das que responderam. Se uma não respondeu, a coluna falta nela.
        for coluna in dict.fromkeys(u.coluna for u in usos):
            achadas = [(b, r[coluna]) for b, r in zip(bases, respostas) if coluna in r]
            if not achadas:
                continue
            # Só com nomes que existem se sabe que são diferentes: o previsto pode mudar.
            existem = {n.nome: _titulo_na_base(b, n.nome) for b, n in achadas if n.existe}
            if len(existem) > 1:
                impedimentos.append(_nao_se_juntam(existem))
            nome = next(iter(existem), achadas[0][1].nome)
            if nome != coluna:
                nomes[coluna] = nome
                base, n = achadas[0]
                if n.fonte:
                    u = next(u for u in usos if u.coluna == coluna)
                    _trocar(t.trocas, u, lado, nome, base, n.fonte.usar)
        self._traduzir_mapeamento(job, lado, bases, usos, nomes, t.trocas)
        return impedimentos

    def _respostas(
        self, usos: list[Uso], lado: str, base: dict[str, Any], achados: _Achados,
        valor: str | None, criadas: Criadas,
    ) -> dict[str, _NaBase]:
        """{coluna da regra: a desta base}, só com as que ela tem ou vai ter."""
        previstas = colunas_valor.previstas(self._store, base["id"], valor)
        respostas = {}
        for coluna in dict.fromkeys(u.coluna for u in usos):
            da_coluna = [u for u in usos if u.coluna == coluna]
            if coluna in achados.iguais:
                respostas[coluna] = _NaBase(coluna, True)
                continue
            # Regras criadas com bases diferentes podem dar o mesmo nome a coisas diferentes.
            if len({(u.fonte, u.efeito) for u in da_coluna}) > 1:
                continue
            if na_base := self._na_base(da_coluna[0], lado, base, achados, valor, criadas):
                respostas[coluna] = na_base
            # Sem saber de onde ela sai na regra, vale a que `garantir` vai criar com esse nome.
            elif coluna in previstas and not any(u.provada or u.da_planilha for u in da_coluna):
                respostas[coluna] = _NaBase(coluna, False)
        return respostas

    def _na_base(
        self, u: Uso, lado: str, base: dict[str, Any], achados: _Achados, valor: str | None,
        criadas: Criadas,
    ) -> _NaBase | None:
        """No lugar de uma que não é *igual*, a partir da fonte dela."""
        achado = achados.fontes[u.fonte]
        fonte = _confirmada(achado)
        if fonte is None:
            return None
        if u.efeito is None:
            return _NaBase(fonte, True, achado)
        if criada := criadas.get((base["id"], fonte, u.efeito)):
            return _NaBase(criada, True, achado)
        nome, op = colunas_valor.derivada_de(
            self._store, base["id"], lado[-1], fonte, u.efeito, valor)
        if op:
            return _NaBase(nome, False, achado, (fonte, op))
        return _NaBase(nome, any(c["nome"] == nome for c in base["colunas"]), achado)

    def _era_dinheiro(self, usos: list[Uso], u: Uso, lado: str) -> bool:
        """A fonte, na base da regra ou quando se confirmou: "Ler de novo" refaz as marcas."""
        return any(x.dinheiro for x in usos if x.fonte == u.fonte) or any(n.dinheiro for n in lembrados(
            self._store, _donos(usos, u.fonte), lado[-1]).get(u.fonte, []))

    def _traduzir_mapeamento(
        self, job: Any, lado: str, bases: list[dict[str, Any]], usos: list[Uso],
        nomes: dict[str, str], trocas: list[dict[str, str]],
    ) -> None:
        """Põe em `nomes` e `trocas` as do mapeamento, também as só *reconhecidas*.

        As que as regras usam ficam com o que se decidiu para elas: aqui não se confirma nada.
        """
        if fotografia.CONCILIACAO not in fotografia.etapas(job):
            return
        pares, donas = self._fotos.mapeamento(job["config_mapeamento_id"])
        dona = donas.get(lado)
        titulos = {**self._fotos.titulos_da_regra(job, lado),
                   **{c["nome"]: c["titulo"] for c in self._fotos.colunas(dona)}}
        existem = {c["nome"] for b in bases for c in b["colunas"]}
        das_regras = {u.coluna for u in usos}
        achadas: dict[str, Achado] = {}
        fontes: dict[str, tuple[Uso, str]] = {}
        for coluna in dict.fromkeys(par[0 if lado == "base_a" else 1] for par in pares):
            if coluna in das_regras or coluna in existem:
                achadas[coluna] = Achado(IGUAL, nomes.get(coluna, coluna))
                continue
            u = self._uso(_NaRegra(coluna, _MAPEAMENTO, None, _MAPEAMENTO,
                                   (_MAPEAMENTO, int(job["config_mapeamento_id"])), dona),
                          lado, titulos)
            # Com os nomes que as regras da rodada guardam para a mesma coluna.
            nas_bases = {self._para_o_mapeamento(u, [*usos, u], lado, b) for b in bases}
            if len(nas_bases) == 1 and (achada := nas_bases.pop()):
                nome, fonte = achada
                achadas[coluna] = Achado(LEMBRADA, nome)
                fontes[coluna] = (u, fonte)
        # Duas do mapeamento na mesma coluna: fica só a que tem o nome dela.
        for coluna, achado in sem_repetir(achadas, [achadas]).items():
            if coluna in fontes and achado.usar:
                u, fonte = fontes[coluna]
                nomes[coluna] = achado.usar
                _trocar(trocas, u, lado, achado.usar, bases[0], fonte)

    def _para_o_mapeamento(
        self, u: Uso, usos: list[Uso], lado: str, base: dict[str, Any]
    ) -> tuple[str, str] | None:
        """(a coluna da base, a fonte dela), sem criar nada."""
        fonte = achar(u.fonte, u.titulo, colunas_da_planilha(self._store, base["id"]), lembrados(
            self._store, _donos(usos, u.fonte), lado[-1]).get(u.fonte, [])).usar
        if fonte is None:
            return None
        if u.efeito is None:
            return fonte, fonte
        nome, op = colunas_valor.derivada_de(
            self._store, base["id"], lado[-1], fonte, u.efeito, None)
        return None if op else (nome, fonte)

    def preparar(
        self, bases: dict[str, list[dict[str, Any]]], traducao: Traducao
    ) -> dict[tuple[int, str, str], str]:
        """Cria nas bases o que a `traducao` promete e marca o dinheiro. Devolve as `Criadas`.

        Chame com a trava dos dados. O nome que saiu pode não ser o previsto: traduza de novo.
        """
        criadas: dict[tuple[int, str, str], str] = {}
        for lado, do_lado in bases.items():
            for base in do_lado:
                base_id = int(base["id"])
                colunas_valor.garantir(
                    self._store, self._data, base_id, traducao.valores.get((lado, base_id)))
                for fonte, op in traducao.criar.get(base_id, {}).values():
                    # `garantir` pode ter criado a mesma, ou ficado com o nome previsto.
                    nome, falta = colunas_valor.derivada_de(
                        self._store, base_id, lado[-1], fonte, op, None)
                    if falta:
                        nome, _ = colunas_valor.criar_manual(
                            self._store, self._data, base_id, fonte, falta, refazer=False)
                    criadas[base_id, fonte, op] = nome
        for base_id, colunas in traducao.dinheiro.items():
            with self._store.tx() as tx:
                if sum(tx.execute(
                        "UPDATE base_columns SET is_monetary=1 WHERE base_id=? AND sqlite_name=? "
                        "AND is_monetary=0", (base_id, c)).rowcount for c in sorted(colunas)):
                    versoes.mudou(tx, base_id)
        return criadas


def _confirmada(achado: Achado) -> str | None:
    """A coluna a usar, se não é preciso perguntar."""
    return achado.usar if achado.situacao in (IGUAL, LEMBRADA) else None


def _veio_da_planilha(coluna: str, col: Mapping[str, Any]) -> bool:
    """Com certeza. Título igual ao nome interno pode ser cópia de uma versão antiga do app."""
    return not col["do_app"] and not col["derivada"] and col["excel_name"] != coluna


def _e_do_app(coluna: str, listadas: Mapping[str, Mapping[str, Any]]) -> bool:
    """Das colunas da base, é uma `ABS`, `Inverter` ou cópia? A que uma atribuição trouxe não é.

    Fora da lista, só ficam as que o app derivou de uma coluna de valor anterior.
    """
    col = listadas.get(coluna)
    if col is None or col["derivada"]:
        return True
    return bool(col["do_app"]) and colunas_valor.pode_ser_derivada(coluna, listadas)


def _e_de_outra(
    u: Uso, lado: str, listadas: Mapping[str, Mapping[str, Any]], valor: str | None,
    da_fonte: Callable[[Uso], Achado],
) -> bool:
    """A coluna da base com o nome da regra foi criada pelo app a partir de outra?

    Duas derivadas disputam nomes como `inverter_a_total` (a `Inverter` de `total` ou a cópia de
    `a_total`) e `abs_total_2`, e quem chega primeiro fica com ele. `listadas` e `valor` são os da
    base. Se um dos dois lados não diz de onde a coluna sai, vale o nome, como sempre.
    """
    if u.coluna not in listadas or not listadas[u.coluna]["do_app"]:
        return False
    fonte, efeito = colunas_valor.origem(u.coluna, lado[-1], listadas, valor)
    if efeito and fonte not in listadas:  # veio de uma atribuição
        return False
    if u.provada:
        # Sem `efeito`, o nome serve a duas fontes: `criar_manual` confere os valores.
        return (fonte, efeito) != (_confirmada(da_fonte(u)), u.efeito)
    # Quem confirmou outra coluna fez isso antes de o app criar uma com este nome.
    achado = da_fonte(u) if efeito else None
    return achado is not None and achado.situacao == LEMBRADA and (
        fonte, efeito) != (achado.usar, u.efeito)


def _valor_na_base(job: Any, usos: list[Uso], achados: _Achados) -> str | None:
    """De que coluna `garantir` parte: a de valor ou, sem conciliar, a que o estorno soma."""
    papel = "valor" if fotografia.CONCILIACAO in fotografia.etapas(job) else "soma"
    u = next((u for u in usos if u.papel == papel), None)
    if u is None:
        return None
    if u.coluna in achados.iguais:
        return u.coluna
    # De `inverter_a_x`, só pelo nome, `garantir` poderia chegar a `x` em vez de `a_x`.
    return _confirmada(achados.fontes[u.fonte]) or u.coluna


def _trocar(
    trocas: list[dict[str, str]], u: Uso, lado: str, nome: str, base: dict[str, Any],
    fonte: str | None,
) -> None:
    """Anota a troca, se a fonte mudou de nome: criar a derivada que falta não é uma."""
    if fonte and fonte != u.fonte:
        trocas.append({"lado": lado[-1], "coluna": u.coluna, "titulo": _numa_linha(u.titulo),
                       "usada": nome, "tituloUsada": _titulo_na_base(base, fonte)})


def _donos(usos: list[Uso], fonte: str) -> list[Dono]:
    """Os da rodada que usam a `fonte`, sem repetir."""
    return list(dict.fromkeys(u.dono for u in usos if u.fonte == fonte))


def _por_lugar(usos: list[Uso]) -> dict[str, list[Uso]]:
    lugares: dict[str, list[Uso]] = {}
    for u in usos:
        if u.lugar:
            lugares.setdefault(u.lugar, []).append(u)
    return lugares


def _sem_disputa(usos: list[Uso], achados: _Achados) -> _Achados:
    """Com `sem_repetir`, pela fonte: `x` e `abs_x` na mesma chave saem da mesma coluna."""
    fontes = sem_repetir({**achados.iguais, **achados.fontes}, [
        {u.coluna if u.coluna in achados.iguais else u.fonte for u in no_lugar}
        for no_lugar in _por_lugar(usos).values()])
    return _Achados(achados.iguais, {fonte: fontes[fonte] for fonte in achados.fontes})


def _mudaram(usos: list[Uso], achados: _Achados, base: dict[str, Any]) -> list[dict[str, Any]]:
    """Uma linha por fonte que a base não tem com o nome da regra, na ordem dos usos."""
    linhas = []
    for fonte in dict.fromkeys(u.fonte for u in usos):
        achado = achados.fontes.get(fonte)
        if achado is None or achado.situacao == IGUAL:
            continue
        da_fonte = [u for u in usos if u.fonte == fonte]
        linhas.append({
            "coluna": fonte, "titulo": _numa_linha(da_fonte[0].titulo),
            "papel": min((u.papel for u in da_fonte), key=_PAPEIS.index),
            "regras": list(dict.fromkeys(u.regra for u in da_fonte)),
            "dinheiro": any(u.dinheiro for u in da_fonte),
            "situacao": achado.situacao, "usar": achado.usar,
            "tituloUsar": achado.usar and _titulo_na_base(base, achado.usar), "sugestoes": []})
    return linhas


def _sugestoes(con: duckdb.DuckDBPyConnection, s: ASugerir) -> list[list[dict[str, Any]]]:
    """As sugestões de cada linha de `s`, na ordem delas."""
    tabela, nomes = s.base["tabela"], [c.nome for c in s.planilha]
    papeis = {linha["papel"] for linha, _ in s.linhas}
    dinheiro = (set(colunas_valor.parecem_dinheiro(con, tabela, nomes))
                if papeis & {"valor", "soma"} else set())
    cancelam = (_com_os_valores(con, tabela, nomes, s.cancelamento)
                if "cancelamento" in papeis else set())
    passam = {"valor": dinheiro, "soma": dinheiro, "cancelamento": cancelam}
    ordens = [ordenar(linha["titulo"], s.planilha, primeiro=candidatas,
                      passam=passam.get(linha["papel"]))[:MAX_SUGESTOES]
              for linha, candidatas in s.linhas]

    sugeridas = list(dict.fromkeys(c for ordem in ordens for c in ordem))
    if not papeis & {"valor", "soma"}:  # senão, já se sabe de todas
        dinheiro = set(colunas_valor.parecem_dinheiro(con, tabela, sugeridas))
    exemplos = {c: _exemplos(con, tabela, c, valor=c in dinheiro) for c in sugeridas}
    return [[{"coluna": c, "titulo": _titulo_na_base(s.base, c), "exemplos": exemplos[c]}
             for c in ordem] for ordem in ordens]


def _com_os_valores(
    con: duckdb.DuckDBPyConnection, tabela: str, colunas: list[str], valores: str
) -> set[str]:
    """Das `colunas`, as que em alguma linha têm um dos `valores` do indicador de cancelamento."""
    achadas = set()
    for c in colunas:
        sql, params = indicador_sql(f'"{c}"', valores)
        # Só nos distintos: normalizar cada linha de todas as colunas demora várias vezes mais.
        distintos = f'SELECT DISTINCT "{c}" FROM "{tabela}"'
        r = con.execute(f"SELECT bool_or({sql}) FROM ({distintos})", params).fetchone()
        if r and r[0]:
            achadas.add(c)
    return achadas


def _exemplos(
    con: duckdb.DuckDBPyConnection, tabela: str, coluna: str, *, valor: bool
) -> list[str]:
    """Os primeiros valores distintos e não vazios, na ordem da planilha, como a tela os escreve."""
    ref = f'"{coluna}"'
    # Apelidos com espaço, que nenhum cabeçalho dá: um nome de coluna como "v" ou "n" tomaria o
    # lugar do apelido, aqui ou dentro de `como_na_tela_sql`.
    celula, linha = '"a celula"', '"a linha"'
    texto = como_na_tela_sql(
        celula, valor=valor, ponto_milhar=valor and usa_ponto_milhar(con, tabela, coluna))
    primeiras = (f'SELECT {ref} AS {celula}, rowid AS {linha} FROM "{tabela}" '
                 f"WHERE rowid < {_LINHAS_DE_EXEMPLO}")
    return [r[0] for r in con.execute(
        f"SELECT {texto} FROM ({primeiras}) WHERE NOT {vazio_sql(celula)} "
        f"GROUP BY 1 ORDER BY min({linha}) LIMIT {_EXEMPLOS}").fetchall()]


def _impedimento(
    usos: list[Uso], bases: list[dict[str, Any]], achados: list[_Achados]
) -> str | None:
    """Por que as bases do lado não se juntam: a primeira coluna com nomes diferentes nelas."""
    for u in usos:
        titulos: dict[str, str] = {}  # {nome interno: título}, na ordem das bases
        for base, achado in zip(bases, achados):
            # Ter a derivada ou só a fonte dela não é diferença: a que falta é criada ao rodar.
            usar = u.fonte if u.coluna in achado.iguais else achado.de(u).usar
            if usar:
                titulos.setdefault(usar, _titulo_na_base(base, usar))
        if len(titulos) > 1:
            return _nao_se_juntam(titulos)
    return None


def _nao_se_juntam(titulos: Mapping[str, str]) -> str:
    """`titulos`: {nome interno: título}."""
    return ("Estas bases chamam a mesma coluna de nomes diferentes: "
            f"{_lista(_distintos(titulos))}. Concilie uma de cada vez.")


def _recusar_contradicao(iguais: list[_Respostas]) -> None:
    """ValueError se as respostas, de bases do mesmo lado e layout, não servem juntas.

    O nome é guardado por layout: o que se confirma para uma vale para todas.
    """
    juntas: dict[str, str] = {}
    for respostas in iguais:
        for nome in respostas.nomes:
            fonte, usar = nome["coluna"], nome["nome"]
            if (antes := juntas.setdefault(fonte, usar)) != usar:
                titulo = next(_numa_linha(u.titulo) for u in respostas.usos if u.fonte == fonte)
                raise ValueError(
                    f'Foram escolhidas colunas diferentes para "{titulo}" em planilhas com os '
                    f"mesmos títulos: {_entre_aspas(respostas.base, [antes, usar])}. "
                    "Escolha a mesma nas duas.")
    for respostas in iguais:
        _recusar_repetidas(respostas.usos, respostas.achados, juntas, respostas.base)


def _recusar_repetidas(
    usos: list[Uso], achados: _Achados, certas: Mapping[Any, Any], base: dict[str, Any]
) -> None:
    """ValueError se uma confirmada cai na coluna que outra da mesma chave ou estorno já ocupa.

    Ocupam as confirmadas, as *iguais* e as *lembradas*, também as lembradas em disputa: se uma
    delas não for trocada junto, a disputa continua depois de gravar.
    """
    for lugar, no_lugar in _por_lugar(usos).items():
        ocupadas: dict[str, dict[str, str]] = {}  # {coluna da base: {fonte: título}}
        for u in no_lugar:
            achado = achados.de(u)
            usar = achado.usar if achado.situacao in (IGUAL, LEMBRADA) else None
            if achado.situacao != IGUAL:
                usar = certas.get(u.fonte, usar)
            if usar:
                ocupadas.setdefault(usar, {})[u.fonte] = _numa_linha(u.titulo)
        for usar, fontes in ocupadas.items():
            if len(fontes) > 1 and not certas.keys().isdisjoint(fontes):
                onde = "No mesmo estorno" if lugar == fotografia.ESTORNO else "Na mesma chave"
                quais = _lista(f'de "{titulo}"' for titulo in fontes.values())
                raise ValueError(f'{onde}, "{_titulo_na_base(base, usar)}" não pode ficar '
                                 f"no lugar {quais}.")


def _numa_linha(titulo: str) -> str:
    """O cabeçalho da planilha pode ter quebra de linha dentro da célula."""
    return " ".join(titulo.split())


def _titulo_na_base(base: dict[str, Any], coluna: str) -> str:
    """O título da coluna na base, ou o nome interno se ela não tem um."""
    return next((t for c in base["colunas"] if c["nome"] == coluna
                 and (t := _numa_linha(c["titulo"]))), coluna)


def _distintos(titulos: Mapping[str, str]) -> list[str]:
    """De {nome interno: título}, os títulos; ou os nomes, se há título repetido."""
    repetido = len(set(titulos.values())) < len(titulos)
    return list(titulos if repetido else titulos.values())


def _entre_aspas(base: dict[str, Any], colunas: Iterable[str]) -> str:
    return _lista(f'"{x}"' for x in _distintos({c: _titulo_na_base(base, c) for c in colunas}))


def _lista(itens: Iterable[str]) -> str:
    """"A, B e C"."""
    *primeiros, ultimo = itens
    return " e ".join([*([", ".join(primeiros)] if primeiros else []), ultimo])
