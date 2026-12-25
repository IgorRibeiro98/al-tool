"""O que as regras de uma conciliação usam nas bases do mês, quando os cabeçalhos mudam.

A regra guarda o nome interno de cada coluna. Aqui se lista quem usa cada uma, com que papel, e
quem é o dono dela (`services.nomes_de_coluna`): é com o dono que os outros nomes ficam. Com isso,
se diz o que mudou de nome em cada base e se guarda o que a pessoa confirmou.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from ..domain.chaves import colunas_na_b
from ..domain.nomes_de_coluna import IGUAL, LEMBRADA, Achado, achar, sem_repetir
from ..engine.data_store import DuckDBStore
from ..engine.db import colunas_da_tabela
from ..metadata.store import MetadataStore
from . import colunas_valor, fotografia
from .nomes_de_coluna import Dono, colunas_da_planilha, lembrados, lembrar
from .titulos import titulo_unico

# Por lado: o campo da base na regra de conciliação.
_BASE_DA_REGRA = {"base_a": "base_contabil_id", "base_b": "base_fiscal_id"}
# Da coluna com mais de um papel, a tela mostra o primeiro destes.
_PAPEIS = ("valor", "soma", "cancelamento", "chave", "estorno")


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


@dataclass(frozen=True)
class _Achados:
    """Numa base: as colunas da regra que ela tem, e o que se achou para as fontes das outras."""

    iguais: dict[str, Achado]  # por `Uso.coluna`
    fontes: dict[str, Achado]  # por `Uso.fonte`

    def de(self, u: Uso) -> Achado:
        return self.iguais.get(u.coluna) or self.fontes[u.fonte]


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
        iguais = {c: Achado(IGUAL, c) for c in colunas & existem}
        titulos = {u.fonte: u.titulo for u in usos if u.coluna not in iguais}
        planilha = colunas_da_planilha(self._store, base["id"]) if titulos else []
        return _Achados(iguais, {
            fonte: achar(fonte, titulo, planilha, lembrados(
                self._store, _donos(usos, fonte), lado[-1]).get(fonte, []))
            for fonte, titulo in titulos.items()})

    # --------------------------------------------------------------- na tela
    def conferir(self, job: Any, bases: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
        """Por base, as colunas que não são *iguais*; por lado, por que as bases não se juntam."""
        saida: list[dict[str, Any]] = []
        impedimentos: list[dict[str, str]] = []
        for lado, do_lado in bases.items():
            usos = self.usos(job, lado) if do_lado else []
            achados = [_sem_disputa(usos, self._procurar(usos, lado, b)) for b in do_lado]
            for base, achado in zip(do_lado, achados):
                if colunas := _mudaram(usos, achado, base):
                    saida.append({"lado": lado[-1], "baseId": base["id"],
                                  "base": fotografia.rotulo_da_base(base), "colunas": colunas})
            if mensagem := _impedimento(usos, do_lado, achados):
                impedimentos.append({"lado": lado[-1], "mensagem": mensagem})
        return {"bases": saida, "impedimentos": impedimentos}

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
            return (f"Estas bases chamam a mesma coluna de nomes diferentes: "
                    f"{_lista(_distintos(titulos))}. "
                    "Concilie uma de cada vez.")
    return None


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
