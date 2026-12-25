"""O resultado de uma conciliação por nota, com os dois lados juntos.

Nota é o grupo de linhas que casaram pela mesma chave (`key_id` + `chave_valor`). Linha sem par,
estornada, cancelada ou ilegível é uma nota sozinha. O id é a primeira linha dela: `A12`, ou `B7`
quando só existe na fiscal.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from math import ceil
from typing import Any, Iterable, Sequence

import duckdb

from ..domain.chaves import normalizar_parte
from ..domain.constants import (
    EPSILON,
    STATUS_CONCILIADO,
    STATUS_FOUND_DIFF,
    STATUS_NAO_AVALIADO,
    STATUS_NOT_FOUND,
)
from ..domain.valores import esta_vazio
from ..engine.sql_chaves import parte_sql
from ..engine.sql_valores import usa_ponto_milhar, valor_sql
from . import busca, fotografia

SITUACOES = {"dif": STATUS_FOUND_DIFF, "nao": STATUS_NOT_FOUND, "nav": STATUS_NAO_AVALIADO,
             "conc": STATUS_CONCILIADO}
_SITUACAO = {status: s for s, status in SITUACOES.items()}
_LADOS = {"a": "base_a", "b": "base_b"}  # letra na API → lado na fotografia
_ORDENS = {"arquivo": [], "diferenca": ["abs(dif) DESC NULLS LAST"]}
_MAIOR_INTEIRO = 2**63 - 1  # LIMIT e OFFSET do DuckDB

Con = duckdb.DuckDBPyConnection


def vazia(
    *, page: int = 1, page_size: int = 50, situacao: str | None = None, grupo: str | None = None,
    lado: str | None = None, ordem: str = "arquivo", **_: object,
) -> dict[str, Any]:
    """A resposta de `listar` sem nada: a rodada ainda não tem resultado.

    Recusa os mesmos filtros que `listar`. Busca e colunas só dá para conferir com um resultado.
    """
    _conferir_pagina(page, page_size, ordem)
    _filtro(situacao, grupo, lado)
    return {
        "page": page, "pageSize": page_size, "total": 0, "totalPages": 0,
        "resumo": _resumo([], comparou=True), "somas": {"a": 0, "b": 0, "diferenca": 0},
        "colunas": {"a": [], "b": []}, "searchColumns": [], "sinalInvertido": False, "data": [],
    }


def listar(
    con: Con, *, tabela: str, foto: dict[str, Any] | None, page: int = 1, page_size: int = 50,
    situacao: str | None = None, grupo: str | None = None, lado: str | None = None,
    search: str | None = None, search_column: str | None = None, ordem: str = "arquivo",
    colunas_a: Sequence[str] = (), colunas_b: Sequence[str] = (),
) -> dict[str, Any]:
    """Uma página de notas. ValueError se um filtro ou uma coluna não existe.

    `resumo` respeita a busca e ignora o filtro; `somas` e `total` respeitam os dois. `grupo` vazio
    é a linha sem marca. `colunas_*`: as que vêm em `a` e `b`, lidas da primeira linha da nota.
    """
    _conferir_pagina(page, page_size, ordem)
    filtro, p_filtro = _filtro(situacao, grupo, lado)
    chaves = _chaves(con, tabela)
    colunas = _colunas(con, tabela, foto)
    pedidas = {"a": _conferir(colunas_a, colunas["a"]), "b": _conferir(colunas_b, colunas["b"])}
    pesquisaveis = (
        busca.colunas_pesquisaveis(foto, fotografia.pares_ligados(foto)) if foto else {})

    achada, exata = "true", "false"
    params: list[object] = []
    if search and search.strip():
        achada, params = busca.filtro(
            con, search, search_column, chaves=chaves, colunas=pesquisaveis, foto=foto)
        exata = f"? IN ({', '.join(['chave_valor', *(_aspas(k) for k in chaves)])})"
        params = [*params, normalizar_parte(search)]
    # Uma ordem total, para as páginas não repetirem notas; com busca, a chave exata vem antes.
    ordenada = ", ".join(["exata DESC", *_ORDENS[ordem], "linha_a NULLS LAST", "linha_b"])
    # Uma consulta só: agrupar as linhas é a parte cara, e as duas leituras saem do mesmo grupo.
    [(fatias, pagina)] = con.execute(
        f"{_notas_sql(tabela, foto, achada=achada, exata=exata)}, fatias AS ({_fatias_sql(filtro)}), "
        f"pagina AS (SELECT * FROM notas WHERE {filtro} ORDER BY {ordenada} LIMIT ? OFFSET ?) "
        f"SELECT ({_LISTA_DE_FATIAS}), (SELECT list(p ORDER BY {ordenada}) FROM pagina p)",
        [*params, *p_filtro, *p_filtro, page_size, (page - 1) * page_size]).fetchall()
    fatias, pagina = fatias or [], pagina or []  # list() de nada é NULL
    total = sum(f["notas"] for f in fatias if f["no_filtro"])
    valores = {x: _valores(con, tabela, foto, x, [n[f"linha_{x}"] for n in pagina], pedidas[x])
               for x in _LADOS}
    return {
        "page": page, "pageSize": page_size, "total": total, "totalPages": ceil(total / page_size),
        "resumo": _resumo(fatias, comparou=bool(chaves)),
        "somas": {saida: _numero(sum(f[campo] or 0 for f in fatias if f["no_filtro"]))
                  for saida, campo in (("a", "valor_a"), ("b", "valor_b"), ("diferenca", "dif"))},
        "colunas": colunas, "searchColumns": busca.opcoes(chaves, pesquisaveis),
        "sinalInvertido": bool(foto and foto["inverter"]),
        "data": [{
            **_cabecalho(n, chaves), "chaveValor": n["chave_valor"],
            "linhasA": n["linhas_a"], "linhasB": n["linhas_b"],
            **{x: valores[x].get(n[f"linha_{x}"]) for x in _LADOS},
        } for n in pagina],
    }


def uma(
    con: Con, *, tabela: str, foto: dict[str, Any] | None, nota_id: str,
    colunas_a: Sequence[str] = (), colunas_b: Sequence[str] = (), limite: int = 50,
) -> dict[str, Any] | None:
    """A nota com a comparação campo a campo e até `limite` linhas de cada lado.

    `nota_id` pode ser qualquer linha da nota; a resposta traz o id dela. None: não há essa linha.
    ValueError se uma coluna não existe.
    """
    colunas = _colunas(con, tabela, foto)
    pedidas = {"a": _conferir(colunas_a, colunas["a"]), "b": _conferir(colunas_b, colunas["b"])}
    achada = _linhas_da_nota(con, tabela, nota_id)
    if achada is None:
        return None
    onde, params = achada
    cursor = con.execute(f"{_notas_sql(tabela, foto, onde=onde)} SELECT * FROM notas", params)
    n = dict(zip((d[0] for d in cursor.description), cursor.fetchone()))
    cabecalho = _cabecalho(n, _chaves(con, tabela))
    pares = _pares(foto)
    lados = {}
    for i, x in enumerate(_LADOS):
        lados[x] = _Lado(
            x, total=n[f"linhas_{x}"], linha=n[f"linha_{x}"], soma=cabecalho[f"valor{x.upper()}"],
            colunas={c["nome"]: c for c in colunas[x]}, pedidas=pedidas[x],
            pareadas=[par[i] for par in pares])
        _do_lado(con, tabela, foto, lados[x], (onde, params), limite)
    return {
        **cabecalho, "nomeDaChave": _nome_da_chave(foto, cabecalho["chave"]),
        "totalA": n["linhas_a"], "totalB": n["linhas_b"],
        "campos": [*_campos_dos_pares(con, foto, lados),
                   *_campo_do_valor(foto, lados, n["dif"]),
                   *_campos_sem_par(foto, lados)],
        "linhasA": lados["a"].linhas, "linhasB": lados["b"].linhas,
    }


def contar(con: Con, tabela: str) -> dict[str, Any]:
    """O `resumo` de `listar`, sem busca, as notas de cada grupo e as linhas de cada base."""
    [(fatias,)] = con.execute(
        f"{_notas_sql(tabela, None)}, fatias AS ({_fatias_sql()}) {_LISTA_DE_FATIAS}").fetchall()
    fatias = fatias or []
    grupos: dict[tuple[str | None, str], int] = {}
    for f in fatias:
        chave = _SITUACAO.get(f["status"]), f["grupo"] or ""
        grupos[chave] = grupos.get(chave, 0) + f["notas"]
    return {**_resumo(fatias, comparou=bool(_chaves(con, tabela))),
            "grupos": [{"situacao": s, "grupo": g, "notas": n} for (s, g), n in grupos.items()],
            "linhas": {x: sum(f[f"linhas_{x}"] for f in fatias) for x in _LADOS}}


# ---------------------------------------------------------------------- notas


def _notas_sql(
    tabela: str, foto: dict[str, Any] | None, *, achada: str = "true", exata: str = "false",
    onde: str = "true",
) -> str:
    """`WITH ... notas AS (...)`, para completar com um SELECT.

    `achada`: condição da busca sobre as linhas; basta uma casar para a nota entrar, inteira.
    `onde`: as linhas que entram no agrupamento; tem de trazer notas inteiras.
    `exata`: a linha tem o termo como chave; com uma chave vazia a comparação dá NULL, que é "não",
    e não um terceiro grupo na ordem. `any_value` serve porque o motor grava os mesmos
    status, grupo, somas e diferença em todas as linhas da nota.
    """
    def valor(x: str) -> str:
        if foto and foto[f"valor_{x}"] is None:  # rodada sem valor deste lado: o motor grava zero
            return "NULL::DOUBLE"
        return f"max(value_{x}) FILTER (origem = '{x.upper()}')"

    return f"""WITH linhas AS (
        SELECT *, {achada} AS achada, COALESCE({exata}, false) AS exata,
               CASE WHEN chave_valor IS NULL THEN origem || row_id
                    ELSE key_id || '|' || chave_valor END AS nota
        FROM {_aspas(tabela)} WHERE {onde}),
    notas AS MATERIALIZED (
        SELECT any_value(status) AS status, any_value(grupo) AS grupo, any_value(key_id) AS key_id,
               any_value(chave_valor) AS chave_valor,
               count(*) FILTER (origem = 'A') AS linhas_a, count(*) FILTER (origem = 'B') AS linhas_b,
               min(row_id) FILTER (origem = 'A') AS linha_a, min(row_id) FILTER (origem = 'B') AS linha_b,
               {valor('a')} AS valor_a, {valor('b')} AS valor_b,
               -- Sem comparação, o motor grava o próprio valor ou zero, e nenhum dos dois é diferença.
               max(difference) FILTER (status IN ('{STATUS_FOUND_DIFF}', '{STATUS_CONCILIADO}')) AS dif,
               bool_or(exata) AS exata
        FROM linhas GROUP BY nota HAVING bool_or(achada))"""


def _fatias_sql(filtro: str = "true") -> str:
    """Contagens e somas por status, grupo, lado e `no_filtro`: dão o resumo, o total e as somas."""
    return (f"SELECT status, grupo, linhas_a > 0 AS tem_a, COALESCE({filtro}, false) AS no_filtro, "
            "count(*) AS notas, sum(linhas_a) AS linhas_a, sum(linhas_b) AS linhas_b, "
            "fsum(valor_a) AS valor_a, fsum(valor_b) AS valor_b, fsum(dif) AS dif "
            "FROM notas GROUP BY 1, 2, 3, 4")


_LISTA_DE_FATIAS = "SELECT list(f ORDER BY f.status, f.grupo) FROM fatias f"


def _conferir_pagina(page: int, page_size: int, ordem: str) -> None:
    if page < 1 or page_size < 1 or page * page_size > _MAIOR_INTEIRO:
        raise ValueError("Página inválida.")
    if ordem not in _ORDENS:
        raise ValueError(f"Ordem desconhecida: {ordem}.")


def _filtro(situacao: str | None, grupo: str | None, lado: str | None) -> tuple[str, list[object]]:
    """Condição sobre `notas`."""
    condicoes: list[str] = []
    params: list[object] = []
    if situacao:
        if situacao not in SITUACOES:
            raise ValueError(f"Situação desconhecida: {situacao}.")
        condicoes.append("status = ?")
        params.append(SITUACOES[situacao])
    if grupo is not None:
        condicoes.append("grupo = ?" if grupo else "grupo IS NULL")
        params += [grupo] if grupo else []
    if lado:
        if lado not in _LADOS:
            raise ValueError(f"Lado desconhecido: {lado}.")
        condicoes.append(f"linhas_{lado} > 0")
    return " AND ".join(condicoes) or "true", params


def _resumo(fatias: Iterable[dict[str, Any]], *, comparou: bool) -> dict[str, Any]:
    """Notas por situação e, se a rodada não comparou as bases, por grupo em cada uma."""
    situacao = dict.fromkeys(SITUACOES, 0)
    grupo: dict[str, dict[str, int]] = {x: {} for x in _LADOS}
    for f in fatias:
        if f["status"] in _SITUACAO:
            situacao[_SITUACAO[f["status"]]] += f["notas"]
        if not comparou:
            do_lado, nome = grupo["a" if f["tem_a"] else "b"], f["grupo"] or ""
            do_lado[nome] = do_lado.get(nome, 0) + f["notas"]
    return {"situacao": situacao, "grupo": grupo}


def _cabecalho(n: dict[str, Any], chaves: list[str]) -> dict[str, Any]:
    """O que a lista e o detalhe dizem igual sobre uma linha de `notas`."""
    return {
        "id": f"A{n['linha_a']}" if n["linhas_a"] else f"B{n['linha_b']}",
        "situacao": _SITUACAO.get(n["status"]), "grupo": n["grupo"],
        # Na linha estornada, `key_id` guarda "Estorno c/", que não é uma chave.
        "chave": n["key_id"] if n["key_id"] in chaves else None,
        "valorA": _numero(n["valor_a"]), "valorB": _numero(n["valor_b"]),
        "diferenca": _numero(n["dif"]),
    }


# ------------------------------------------------------------------- uma nota


@dataclass
class _Lado:
    """Um lado de uma nota: o que se sabe dele e, depois de `_do_lado`, as linhas."""

    x: str  # "a" ou "b"
    total: int
    linha: int | None  # a primeira
    soma: float | None
    colunas: dict[str, dict[str, Any]]  # as da lista da base, por nome
    pedidas: list[str]
    pareadas: list[str]  # a coluna deste lado em cada par, na ordem de `_pares`
    linhas: list[dict[str, Any]] = field(default_factory=list)
    primeira: dict[str, Any] = field(default_factory=dict)  # pedidas e pareadas da primeira linha

    def titulo(self, nome: str) -> str:
        """Coluna que saiu da lista, mas ficou na tabela, aparece pelo nome interno."""
        return self.colunas[nome]["titulo"] if nome in self.colunas else nome

    def monetaria(self, nome: str) -> bool:
        """Como `fotografia._chaves`: fora da lista não é."""
        return nome in self.colunas and self.colunas[nome]["monetaria"]


def _linhas_da_nota(con: Con, tabela: str, nota_id: str) -> tuple[str, list[object]] | None:
    """A condição que traz as linhas da nota em que está a linha `nota_id`, ou None."""
    # O tamanho vem antes: `int` recusa textos enormes, e o DuckDB, números acima de 2**63.
    if not re.fullmatch(r"[AB][0-9]{1,19}", nota_id) or int(nota_id[1:]) > _MAIOR_INTEIRO:
        return None
    linha: list[object] = [nota_id[0], int(nota_id[1:])]
    achada = con.execute(f"SELECT key_id, chave_valor FROM {_aspas(tabela)} "
                         "WHERE origem = ? AND row_id = ?", linha).fetchone()
    if achada is None:
        return None
    if achada[1] is None:  # sem par: a linha é a nota
        return "origem = ? AND row_id = ?", linha
    return "key_id = ? AND chave_valor = ?", list(achada)


def _do_lado(
    con: Con, tabela: str, foto: dict[str, Any] | None, lado: _Lado,
    nota: tuple[str, list[object]], limite: int,
) -> None:
    """Lê as linhas do lado, na ordem do arquivo. `nota`: a condição de `_linhas_da_nota`."""
    x, (onde, params) = lado.x, nota
    ids = [r[0] for r in con.execute(
        f"SELECT row_id FROM {_aspas(tabela)} WHERE {onde} AND origem = '{x.upper()}' "
        "ORDER BY row_id LIMIT ?", [*params, limite]).fetchall()]
    if not ids:
        return
    lidas = list(dict.fromkeys([*lado.pedidas, *lado.pareadas]))
    base: dict[int, tuple[Any, Any]]
    if foto is None:
        valores = _valores(con, tabela, None, x, ids, lidas)
        # O resultado guarda a soma do lado: só com uma linha ela é o valor da linha.
        valor = dict.fromkeys(ids, lado.soma if lado.total == 1 else None)
        base = dict.fromkeys(ids, (None, None))
    else:
        fotografado = foto[_LADOS[x]]
        varias = ([fotografado["origem"], fotografado["periodo"]]
                  if fotografado.get("periodo") else [])
        valores = _valores(con, tabela, foto, x, ids, list(dict.fromkeys([*lidas, *varias])))
        valor = _valor_das_linhas(con, tabela, foto, x, ids)
        if varias:
            base = {i: (valores[i][varias[0]], valores[i][varias[1]] or None) for i in ids}
        else:
            [parte] = fotografia.partes(fotografado)
            base = dict.fromkeys(ids, (parte["nome"], parte["periodo"]))
    lado.linhas = [{"rowId": i, "base": base[i][0], "periodo": base[i][1], "valor": valor[i],
                    "valores": {c: valores[i][c] for c in lado.pedidas}} for i in ids]
    lado.primeira = valores[ids[0]]


def _valor_das_linhas(
    con: Con, tabela: str, foto: dict[str, Any], x: str, ids: list[int],
) -> dict[int, Any]:
    """O valor de cada linha como entrou na soma; se ilegível, o texto da célula."""
    coluna = foto[f"valor_{x}"]
    if coluna is None:
        return dict.fromkeys(ids)
    sinal = -1 if x == "b" and foto["inverter"] else 1
    lidas = _valores(con, tabela, foto, x, ids, [coluna], monetarias={coluna})

    def valor(v: Any) -> Any:
        if isinstance(v, float):
            return _numero(sinal * v)
        return 0.0 if esta_vazio(v) else v

    return {i: valor(lidas[i][coluna]) for i in ids}


def _pares(foto: dict[str, Any] | None) -> list[tuple[str, str]]:
    """Os pares de `pares_ligados` que viram linha de comparação: sem repetir, sem derivadas e sem
    o dos valores, que tem a sua linha."""
    if foto is None:
        return []
    derivadas = [{c["nome"] for c in (foto[lado] or {"colunas": []})["colunas"] if c.get("derivada")}
                 for lado in fotografia.LADOS]
    return [(a, b) for a, b in dict.fromkeys(fotografia.pares_ligados(foto))
            if a not in derivadas[0] and b not in derivadas[1]
            and (a, b) != (foto["valor_a"], foto["valor_b"])]


def _campo(
    titulo_a: str | None, titulo_b: str | None, a: Any, b: Any, igual: bool | None = None,
    *, valor: bool = False,
) -> dict[str, Any]:
    return {"tituloA": titulo_a, "tituloB": titulo_b, "a": a, "b": b, "igual": igual,
            "valor": valor}


def _campos_dos_pares(
    con: Con, foto: dict[str, Any] | None, lados: dict[str, _Lado],
) -> list[dict[str, Any]]:
    """Com várias linhas num lado, as colunas são as da primeira e não se comparam."""
    a, b = lados["a"], lados["b"]
    return [_campo(a.titulo(ca), b.titulo(cb), a.primeira.get(ca), b.primeira.get(cb), igual)
            for ca, cb, igual in zip(a.pareadas, b.pareadas, _iguais(con, foto, lados))]


def _iguais(con: Con, foto: dict[str, Any] | None, lados: dict[str, _Lado]) -> list[bool | None]:
    """Se cada par diz a mesma coisa, lido como o motor lê uma chave. Só com uma linha por lado.

    A leitura é a `parte_sql` do motor: basta um lado monetário para o par ser valor, e o ponto de
    milhar é o de cada coluna. Refazê-la em Python arredonda e lê "1.234" de outro jeito.
    """
    a, b = lados["a"], lados["b"]
    if foto is None or not a.pareadas or not a.total == 1 == b.total:
        return [None] * len(a.pareadas)
    valor = [a.monetaria(ca) or b.monetaria(cb) for ca, cb in zip(a.pareadas, b.pareadas)]
    partes = {}
    for x, lado in lados.items():
        tabela = foto[_LADOS[x]]["tabela"]
        leituras = ", ".join(
            f"row({', '.join(parte_sql(_aspas(c), valor=v, ponto_milhar=pm) for pm in (False, True))})"
            for c, v in zip(lado.pareadas, valor))
        lidas = con.execute(f"SELECT {leituras} FROM {_aspas(tabela)} WHERE rowid = ?",
                            [lado.linha]).fetchone()
        # Como em `_valores`: a coluna inteira só é lida se o jeito dela muda este texto.
        partes[x] = [com if sem != com and usa_ponto_milhar(con, tabela, c) else sem
                     for c, (sem, com) in zip(lado.pareadas, lidas)]
    return [pa == pb for pa, pb in zip(partes["a"], partes["b"])]


def _campo_do_valor(
    foto: dict[str, Any] | None, lados: dict[str, _Lado], diferenca: float | None,
) -> list[dict[str, Any]]:
    """A linha do valor. Vazia: a rodada não tem coluna de valor.

    `diferenca`: a que o motor gravou. Refazer a conta aqui discordaria dele no limite.
    """
    coluna = {x: foto[f"valor_{x}"] if foto else None for x in _LADOS}
    if foto is not None and not any(coluna.values()):
        return []
    # Sem soma e com linha, o valor é ilegível: mostra o texto.
    visto = [lado.linhas[0]["valor"] if lado.soma is None and lado.linhas else lado.soma
             for lado in lados.values()]
    # A linha estornada também tem diferença gravada (zero), sem ter o outro lado.
    comparada = diferenca is not None and all(lado.total for lado in lados.values())
    return [_campo(
        *(lados[x].titulo(c) if c else None for x, c in coluna.items()), *visto,
        abs(diferenca) <= EPSILON if comparada else None, valor=True)]


def _campos_sem_par(
    foto: dict[str, Any] | None, lados: dict[str, _Lado],
) -> list[dict[str, Any]]:
    """As colunas pedidas que não estão num par nem são a do valor, cada uma do seu lado."""
    out = []
    for x, lado in lados.items():
        mostradas = {*lado.pareadas, foto[f"valor_{x}"] if foto else None}
        for nome in lado.pedidas:
            if nome not in mostradas:
                titulo, v = lado.titulo(nome), lado.primeira.get(nome)
                out.append(_campo(titulo, None, v, None) if x == "a"
                           else _campo(None, titulo, None, v))
    return out


def _nome_da_chave(foto: dict[str, Any] | None, chave: str | None) -> str | None:
    """Os títulos das colunas da chave na Base A: "Nota Fiscal e Valor"."""
    if foto is None or chave is None:
        return None
    titulos = {c["nome"]: c["titulo"] for c in foto["base_a"]["colunas"]}
    [nomes] = [[titulos.get(c, c) for c in k["a"]] for k in foto["chaves"] if k["id"] == chave]
    return " e ".join(filter(None, [", ".join(nomes[:-1]), nomes[-1]]))


# -------------------------------------------------------------------- colunas


def _colunas(con: Con, tabela: str, foto: dict[str, Any] | None) -> dict[str, list[dict[str, Any]]]:
    """As colunas de cada base. Primeiro as `padrao`, que a tela mostra de saída, na ordem delas.

    Sem fotografia, só se conhecem as que estão no JSON da linha: as das chaves e a de valor.
    """
    if foto is None:
        out = {}
        for x in _LADOS:
            linha = con.execute(f"SELECT {x}_values FROM {_aspas(tabela)} "
                                f"WHERE {x}_values IS NOT NULL LIMIT 1").fetchone()
            out[x] = [{"nome": n, "titulo": n, "monetaria": False, "padrao": True}
                      for n in (json.loads(linha[0]) if linha else {})]
        return out
    out = {}
    for x, lado in _LADOS.items():
        todas = {c["nome"]: c for c in (foto[lado] or {"colunas": []})["colunas"]}
        de_saida = [n for n in _de_saida(foto, x) if n in todas and not todas[n].get("derivada")]
        out[x] = [{"nome": n, "titulo": todas[n]["titulo"], "monetaria": todas[n]["monetaria"],
                   "padrao": n in de_saida} for n in dict.fromkeys([*de_saida, *todas])]
    return out


def _de_saida(foto: dict[str, Any], x: str) -> list[str]:
    """As da primeira chave e as mapeadas, menos a de valor, que já tem a sua coluna na tela."""
    if not foto["chaves"]:
        return fotografia.colunas_da_regra(foto)[_LADOS[x]]
    mapeadas = [par[0 if x == "a" else 1] for par in foto["mapeamentos"]]
    return [n for n in [*foto["chaves"][0][x], *mapeadas] if n != foto[f"valor_{x}"]]


def _conferir(pedidas: Sequence[str], colunas: list[dict[str, Any]]) -> list[str]:
    """As pedidas, sem repetir. Só um nome da lista da base pode entrar no SQL."""
    existem = {c["nome"] for c in colunas}
    for nome in pedidas:
        if nome not in existem:
            raise ValueError(f'A coluna "{nome}" não existe nesta conciliação.')
    return list(dict.fromkeys(pedidas))


def _valores(
    con: Con, tabela: str, foto: dict[str, Any] | None, x: str, linhas: Sequence[int | None],
    colunas: Sequence[str], *, monetarias: Iterable[str] = (),
) -> dict[int, dict[str, Any]]:
    """{linha: {coluna: valor}}. Coluna monetária sai como número; se ilegível, como veio.

    `monetarias`: colunas a ler como número mesmo que a base não as marque assim.
    """
    existem = [i for i in linhas if i is not None]
    if not existem or not colunas:
        return {i: {} for i in existem}
    ids = ", ".join(str(int(i)) for i in existem)
    if foto is None:
        return {i: {c: dados[c] for c in colunas} for i, dados in (
            (r[0], json.loads(r[1])) for r in con.execute(
                f"SELECT row_id, {x}_values FROM {_aspas(tabela)} "
                f"WHERE origem = '{x.upper()}' AND row_id IN ({ids})").fetchall())}
    base = foto[_LADOS[x]]
    monetarias = {*monetarias, *(c["nome"] for c in base["colunas"] if c["monetaria"])}

    def campo(c: str) -> str:
        """(texto, lido com ponto decimal, lido com ponto de milhar)"""
        ref = _aspas(c)
        return f"row({ref}, " + ", ".join(
            valor_sql(ref, ponto_milhar=pm) if c in monetarias else "NULL" for pm in (False, True)) + ")"

    lidas = con.execute(f"SELECT {', '.join(['rowid', *map(campo, colunas)])} "
                        f"FROM {_aspas(base['tabela'])} WHERE rowid IN ({ids})").fetchall()
    out: dict[int, dict[str, Any]] = {r[0]: {} for r in lidas}
    for k, c in enumerate(colunas, 1):
        # Só "1.234" muda com o jeito da coluna, e descobrir o jeito exige ler a coluna inteira.
        milhar = any(r[k][1] != r[k][2] for r in lidas) and usa_ponto_milhar(con, base["tabela"], c)
        for r in lidas:
            texto, numero = r[k][0], r[k][2 if milhar else 1]
            out[r[0]][c] = texto if numero is None else numero + 0.0
    return out


# ---------------------------------------------------------------------- comum


def _chaves(con: Con, tabela: str) -> list[str]:
    """As colunas CHAVE_n do resultado. Nenhuma: a rodada não comparou as bases."""
    cols = con.execute(f"SELECT * FROM {_aspas(tabela)} LIMIT 0").description
    return [c[0] for c in cols if re.fullmatch(r"CHAVE_\d+", c[0])]


def _numero(n: float | None) -> float | None:
    """Seis casas, como o motor, e zero sem sinal: com o sinal invertido, 0 vira -0.0."""
    return None if n is None else round(n, 6) + 0.0


def _aspas(nome: str) -> str:
    return '"' + nome.replace('"', '""') + '"'
