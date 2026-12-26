"""As colunas sem título de uma atribuição: são mesmo as que foram escolhidas?

O nome interno delas (`col_2`) conta desde a coluna A da planilha, e em outra planilha pode ser de
outra coluna. Quem compara é `domain.nomes_de_coluna.achar`. A atribuição não tem onde perguntar: na
dúvida, recusa. Cada função devolve a frase da recusa, ou None. A derivada (`abs_col_2`) segue a origem.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from typing import Any

from ..domain.nomes_de_coluna import IGUAL, LEMBRADA, Nome, SemTitulo, achar, nome_de_sem_titulo
from ..metadata.store import MetadataStore
from . import colunas_valor, foto_da_atribuicao
from .conferencia_de_nomes import lugar_sem_titulo
from .nomes_de_coluna import colunas_da_planilha, lembrados
from .titulos import sem_titulo as pela_letra

_LADOS = {"CONTABIL": ("a", "contabil"), "FISCAL": ("b", "fiscal")}


class _Base:
    def __init__(self, store: MetadataStore, base_id: int) -> None:
        linha = store.query_one("SELECT nome, tipo, leituras FROM bases WHERE id=?", (base_id,))
        assert linha is not None
        self.id = base_id
        self.nome = str(linha["nome"] or f"Base {base_id}")
        self.leituras = linha["leituras"]
        self.lado, self.campo = _LADOS[linha["tipo"]]
        self.listadas: dict[str, dict[str, Any]] = {
            str(r["sqlite_name"]): dict(r) for r in store.query_all(
                "SELECT * FROM base_columns WHERE base_id=?", (base_id,))}
        self.planilha = colunas_da_planilha(store, base_id)
        self.titulos = tuple(c.titulo for c in self.planilha)
        self._valor = colunas_valor.atual(store, base_id)

    def fonte(self, coluna: str) -> str:
        return colunas_valor.origem(coluna, self.lado, self.listadas, self._valor)[0]

    def sem_titulo(self, fonte: str) -> bool:
        linha = self.listadas.get(fonte)
        if linha is None or linha["do_app"]:  # a que o app criou tem o nome interno por título
            return nome_de_sem_titulo(fonte)
        return not str(linha["excel_name"] or "").strip()

    def trazida(self, coluna: str) -> bool:
        """Uma atribuição a criou? A cópia do botão também é do app, mas a base tem a origem dela."""
        linha, fonte = self.listadas.get(coluna), self.fonte(coluna)
        return bool(linha and linha["do_app"]) and (fonte == coluna or fonte not in self.listadas)

    def e_a_mesma(
        self, fonte: str, lugares: Iterable[SemTitulo], nomes: Iterable[Nome] = ()
    ) -> bool:
        """`lugares`: onde ela está em outras planilhas. Só diz algo a de títulos iguais aos daqui."""
        iguais = {x for x in lugares if x.titulos == self.titulos}
        achado = achar(fonte, "", self.planilha, list(nomes), iguais or {SemTitulo()})
        return achado.usar == fonte and achado.situacao in (IGUAL, LEMBRADA)


def recusa_da_chave(
    store: MetadataStore, base_id: int, par_id: int, colunas: Iterable[str]
) -> str | None:
    """`colunas`: as da chave no lado da base.

    A chave não guarda de que base vieram. O que se sabe dela são as bases das regras de conciliação
    que a usam e o que alguém já confirmou.
    """
    base = _Base(store, base_id)
    par = store.query_one("SELECT * FROM keys_pairs WHERE id=?", (par_id,))
    if par is None:
        return None  # quem chama já diz
    chave_id = par[f"{base.campo}_key_id"]
    das_regras = [r["id"] for r in store.query_all(
        f"SELECT DISTINCT c.base_{base.campo}_id id FROM configs_conciliacao c "
        "JOIN configs_conciliacao_keys k ON k.config_conciliacao_id = c.id "
        "LEFT JOIN keys_pairs p ON p.id = k.keys_pair_id "
        f"WHERE coalesce(p.{base.campo}_key_id, k.{base.campo}_key_id) = ?", (chave_id,)) if r["id"]]
    for coluna in colunas:
        fonte = base.fonte(coluna)
        lugares = [(i, x) for i in das_regras if (x := lugar_sem_titulo(store, i, fonte))]
        if not base.sem_titulo(fonte) and not any(x.titulos for _, x in lugares):
            continue
        # Planilhas sem título nenhum são todas iguais: só vale a própria base.
        provas = [x for i, x in lugares if i == base_id or any(x.titulos)]
        nomes = lembrados(store, [("chave", chave_id)], base.lado).get(fonte, [])
        if not base.e_a_mesma(fonte, provas, nomes):
            return (f'A chave "{par["nome"]}" usa uma coluna sem título ({pela_letra(fonte)}), e não dá '
                    f'para saber se na base "{base.nome}" ela é a mesma. Use outra chave. Ou dê um '
                    "título à coluna na planilha, leia a base de novo e corrija a chave, em Regras.")
    return None


def recusa_das_copiadas(
    store: MetadataStore, origem_id: int, destino_id: int, copiadas: Iterable[str],
    no_destino: set[str],
) -> str | None:
    """A copiada vai para a de mesmo nome interno do destino, que pode ser outra. `no_destino`: as da
    tabela dele."""
    origem, destino = _Base(store, origem_id), _Base(store, destino_id)
    for coluna in copiadas:
        fonte = origem.fonte(coluna)
        if coluna not in no_destino or not origem.sem_titulo(fonte) or destino.trazida(coluna):
            continue
        lugar = lugar_sem_titulo(store, origem_id, fonte)
        provas = [lugar] if lugar and any(lugar.titulos) else []
        if destino.fonte(coluna) != fonte or not destino.e_a_mesma(fonte, provas):
            return (f'A base "{destino.nome}" já tem uma coluna no lugar de "{pela_letra(fonte)}", e, sem '
                    f'título na base "{origem.nome}", não dá para saber se é a mesma. Tire a coluna da '
                    "cópia. Ou dê um título a ela na planilha e leia a base de novo.")
    return None


def planilha_da_origem(
    store: MetadataStore, origem_id: int, copiadas: Iterable[str]
) -> list[list[str]] | None:
    """[[nome, título]], para saber depois se a base mudou. None se todas as copiadas têm título."""
    base = _Base(store, origem_id)
    if not any(base.sem_titulo(base.fonte(c)) for c in copiadas):
        return None
    return [[c.nome, c.titulo] for c in base.planilha]


def recusa_da_releitura(
    store: MetadataStore, run: Mapping[str, Any], copiadas: Iterable[str]
) -> str | None:
    """A base de origem foi lida de novo desde que `run` foi criada, e a coluna pode ser outra?"""
    foto = json.loads(run["fotografia"] or "{}")
    base = _Base(store, int(run["base_origem_id"]))
    if "origem" in foto.get("leituras", {}):
        if foto["leituras"]["origem"] == base.leituras:
            return None
    elif not foto_da_atribuicao.relida(store, base.id, run["created_at"]):
        return None
    antes = foto.get("planilha") or []
    titulos = tuple(titulo for _, titulo in antes)
    onde = {nome: SemTitulo(titulos, i) for i, (nome, titulo) in enumerate(antes)
            if not titulo and any(titulos)}
    for coluna in copiadas:
        fonte = base.fonte(coluna)
        if (fonte in onde or base.sem_titulo(fonte)) and not base.e_a_mesma(
                fonte, [onde[fonte]] if fonte in onde else []):
            return foi_lida_de_novo(base.nome, fonte)
    return None


def recusa_da_tela(
    store: MetadataStore, origem_id: int, leituras: int, copiadas: Iterable[str]
) -> str | None:
    """`leituras`: as da base de origem quando a tela mostrou as colunas dela."""
    base = _Base(store, origem_id)
    if base.leituras == leituras:
        return None
    fonte = next((f for c in copiadas if base.sem_titulo(f := base.fonte(c))), None)
    return fonte and foi_lida_de_novo(base.nome, fonte)


def foi_lida_de_novo(base: str, fonte: str) -> str:
    return (f'A base "{base}" foi lida de novo, e não dá para saber se "{pela_letra(fonte)}" ainda é a '
            "coluna escolhida. Confira a coluna e faça outra cópia.")
